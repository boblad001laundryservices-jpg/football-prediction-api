
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    const reply = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, "Content-Type": "application/json" }
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    const url = new URL(request.url);

    if (url.pathname === "/") {
      return reply({
        status: "online",
        service: "bob_lad Football Prediction API",
        version: "12.0-accuracy-tracker"
      });
    }

    const apiKey = env.SPORTAPI_KEY;

    if (!apiKey) {
      return reply({
        error: "SPORTAPI_KEY is missing. Add it in Cloudflare secrets."
      }, 500);
    }

    const cache = caches.default;

    async function sportApi(path, cacheMinutes = 60) {
      const apiUrl = "https://sportapi.ai/api" + path;
      const cacheKey = new Request(
        url.origin + "/__sportapi_cache?url=" + encodeURIComponent(apiUrl)
      );

      if (cacheMinutes > 0) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) {
            return {
              ok: true,
              data: await cached.json(),
              cached: true
            };
          }
        } catch (e) {}
      }

      try {
        const response = await fetch(apiUrl, {
          headers: {
            "X-Api-Key": apiKey,
            "Accept": "application/json"
          }
        });

        const data = await response.json();

        if (!response.ok || data.success === false) {
          return { ok: false, status: response.status, data };
        }

        if (cacheMinutes > 0) {
          try {
            await cache.put(
              cacheKey,
              new Response(JSON.stringify(data), {
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control": `public, max-age=${Math.max(1, Math.floor(cacheMinutes * 60))}`
                }
              })
            );
          } catch (e) {}
        }

        return { ok: true, data, cached: false };
      } catch (e) {
        return {
          ok: false,
          status: 502,
          data: { error: "Could not contact SportAPI" }
        };
      }
    }

    function makeSlug(value) {
      return value.normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
        .replace(/&/g, "and")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    }

    const aliases = {
      "man-city": "manchester-city",
      "man-utd": "manchester-united",
      "man-united": "manchester-united",
      "spurs": "tottenham-hotspur",
      "tottenham": "tottenham-hotspur",
      "wolves": "wolverhampton-wanderers",
      "west-ham": "west-ham-united",
      "newcastle": "newcastle-united"
    };

    function getTodayDate() {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(new Date());

      const values = {};
      for (const part of parts) values[part.type] = part.value;

      return `${values.year}-${values.month}-${values.day}`;
    }

    function validDate(value) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    }

    function extractFixture(payload) {
      let value = payload;

      for (let i = 0; i < 5; i++) {
        if (!value || typeof value !== "object") break;

        if (
          value.id != null &&
          (value.home_id != null || value.home_team != null ||
            value.home?.id != null || value.teams?.home?.id != null)
        ) return value;

        value =
          value.fixture ||
          value.data?.fixture ||
          value.data ||
          value.result?.fixture ||
          value.result ||
          value;
      }

      return null;
    }

    function fixtureStatus(fixture) {
      return String(
        fixture?.status?.short ||
        fixture?.status ||
        fixture?.fixture?.status?.short ||
        ""
      ).toUpperCase();
    }

    function fixtureTeamId(fixture, side) {
      return fixture?.[side + "_id"] ??
        fixture?.[side]?.id ??
        fixture?.teams?.[side]?.id ??
        null;
    }

    function fixtureTeamName(fixture, side) {
      return fixture?.[side + "_team"] ||
        fixture?.[side]?.name ||
        fixture?.teams?.[side]?.name ||
        "";
    }

    function fixtureKickoff(fixture) {
      return fixture?.kickoff_utc ||
        fixture?.datetime ||
        fixture?.date ||
        fixture?.fixture?.date ||
        "";
    }

    function fixtureScore(fixture, side) {
      const value = fixture?.[side + "_score"] ??
        fixture?.goals?.[side] ??
        fixture?.score?.fulltime?.[side];

      return value == null ? null : Number(value);
    }

    function isFinished(status) {
      return [
        "FT", "AET", "PEN", "PENS",
        "FINISHED", "COMPLETED"
      ].includes(status);
    }

    // =====================================
    // ACCURACY TRACKER — SAVE PREDICTION
    // =====================================

    if (url.pathname === "/api/predictions" && request.method === "POST") {
      if (!env.BOBLAD_PREDICTIONS) {
        return reply({
          error: "BOBLAD_PREDICTIONS KV binding is missing. Check Cloudflare settings."
        }, 500);
      }

      let body;

      try {
        const raw = await request.text();
        if (raw.length > 30000) {
          return reply({ error: "Prediction data is too large." }, 413);
        }
        body = JSON.parse(raw);
      } catch (e) {
        return reply({ error: "Invalid JSON request." }, 400);
      }

      const fixtureId = String(body.fixtureId || "").trim();
      const homeId = String(body.homeId || "").trim();
      const awayId = String(body.awayId || "").trim();

      if (
        !/^\d+$/.test(fixtureId) ||
        !/^\d+$/.test(homeId) ||
        !/^\d+$/.test(awayId) ||
        homeId === awayId
      ) {
        return reply({
          error: "A valid fixture ID and two different team IDs are required."
        }, 400);
      }

      const kickoff = body.kickoff || body.date || "";

      if (!kickoff || !Number.isFinite(new Date(kickoff).getTime())) {
        return reply({
          error: "A valid fixture kickoff date and time are required."
        }, 400);
      }

      if (new Date(kickoff).getTime() <= Date.now()) {
        return reply({
          error: "Predictions can only be saved before kickoff."
        }, 400);
      }

      const picks = body.scorePicks ||
        body.topScores ||
        body.correctScores;

      if (!Array.isArray(picks) || picks.length < 1) {
        return reply({
          error: "At least one correct-score prediction is required."
        }, 400);
      }

      const cleanPicks = picks.slice(0, 3).map(pick => ({
        home: Number(pick.home ?? pick.homeScore),
        away: Number(pick.away ?? pick.awayScore),
        probability: Number(
          pick.probability ?? pick.prob ?? pick.percentage
        )
      }));

      if (cleanPicks.some(p =>
        !Number.isInteger(p.home) ||
        !Number.isInteger(p.away) ||
        p.home < 0 || p.away < 0 ||
        !Number.isFinite(p.probability)
      )) {
        return reply({
          error: "Correct-score predictions have an invalid format."
        }, 400);
      }

      // Verify the fixture directly with SportAPI.
      const verified = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureId),
        0
      );

      if (!verified.ok) {
        return reply({
          error: "Could not verify this fixture with SportAPI. Prediction was not saved.",
          details: verified.data
        }, 502);
      }

      const fixture = extractFixture(verified.data);

      if (!fixture) {
        return reply({
          error: "SportAPI did not return a verifiable fixture."
        }, 422);
      }

      const actualHomeId = String(fixtureTeamId(fixture, "home") ?? "");
      const actualAwayId = String(fixtureTeamId(fixture, "away") ?? "");
      const status = fixtureStatus(fixture);

      if (actualHomeId !== homeId || actualAwayId !== awayId) {
        return reply({
          error: "The selected teams do not match this fixture ID."
        }, 409);
      }

      if (isFinished(status) || [
        "LIVE", "1H", "2H", "HT", "ET", "P",
        "INPLAY", "IN_PLAY"
      ].includes(status)) {
        return reply({
          error: "This match has already started or finished. Prediction was not saved."
        }, 409);
      }

      const verifiedKickoff = fixtureKickoff(fixture);

      if (
        verifiedKickoff &&
        Number.isFinite(new Date(verifiedKickoff).getTime()) &&
        new Date(verifiedKickoff).getTime() <= Date.now()
      ) {
        return reply({
          error: "This fixture is no longer upcoming. Prediction was not saved."
        }, 409);
      }

      const key = "prediction:" + fixtureId;
      const existing = await env.BOBLAD_PREDICTIONS.get(key);

      if (existing) {
        return reply({
          error: "A prediction has already been saved for this fixture.",
          fixtureId
        }, 409);
      }

      const prediction = {
        fixtureId,
        homeId,
        awayId,
        homeTeam: fixtureTeamName(fixture, "home") ||
          body.homeTeam || "Home team",
        awayTeam: fixtureTeamName(fixture, "away") ||
          body.awayTeam || "Away team",
        competition: body.competition || body.league || "",
        kickoff: verifiedKickoff || kickoff,
        scorePicks: cleanPicks,
        outcomeProbabilities: body.outcomeProbabilities ||
          body.outcomes || null,
        expectedGoals: body.expectedGoals || null,
        savedAt: new Date().toISOString(),
        status: "pending",
        actualScore: null,
        exactScoreHit: null,
        topThreeHit: null,
        outcomeHit: null
      };

      await env.BOBLAD_PREDICTIONS.put(
        key,
        JSON.stringify(prediction)
      );

      return reply({
        success: true,
        message: "Prediction saved successfully before kickoff.",
        prediction
      }, 201);
    }

    // =====================================
    // ACCURACY TRACKER — READ SAVED PICKS
    // =====================================

    if (
      url.pathname === "/api/predictions" &&
      request.method === "GET"
    ) {
      if (!env.BOBLAD_PREDICTIONS) {
        return reply({ error: "BOBLAD_PREDICTIONS KV binding is missing." }, 500);
      }

      const listing = await env.BOBLAD_PREDICTIONS.list({
        prefix: "prediction:",
        limit: 200
      });

      const predictions = [];

      for (const item of listing.keys) {
        const value = await env.BOBLAD_PREDICTIONS.get(item.name);
        if (value) {
          try {
            predictions.push(JSON.parse(value));
          } catch (e) {}
        }
      }

      predictions.sort((a, b) =>
        new Date(b.savedAt) - new Date(a.savedAt)
      );

      return reply({
        success: true,
        total: predictions.length,
        predictions
      });
    }

    // =====================================
    // ACCURACY TRACKER — CHECK RESULTS
    // =====================================

    if (
      url.pathname === "/api/predictions/accuracy" &&
      request.method === "GET"
    ) {
      if (!env.BOBLAD_PREDICTIONS) {
        return reply({ error: "BOBLAD_PREDICTIONS KV binding is missing." }, 500);
      }

      const listing = await env.BOBLAD_PREDICTIONS.list({
        prefix: "prediction:",
        limit: 200
      });

      const predictions = [];

      for (const item of listing.keys) {
        const value = await env.BOBLAD_PREDICTIONS.get(item.name);
        if (!value) continue;

        try {
          const prediction = JSON.parse(value);

          if (prediction.status !== "settled") {
            const result = await sportApi(
              "/fixtures/" + encodeURIComponent(prediction.fixtureId),
              0
            );

            if (result.ok) {
              const fixture = extractFixture(result.data);
              const status = fixtureStatus(fixture);

              if (fixture && isFinished(status)) {
                const actualHome = fixtureScore(fixture, "home");
                const actualAway = fixtureScore(fixture, "away");

                if (
                  Number.isFinite(actualHome) &&
                  Number.isFinite(actualAway)
                ) {
                  const exactScoreHit = prediction.scorePicks.some(
                    p => p.home === actualHome && p.away === actualAway
                  );

                  const topPick = prediction.scorePicks[0];
                  const topThreeHit = prediction.scorePicks.some(
                    p => p.home === actualHome && p.away === actualAway
                  );

                  let actualOutcome = "draw";
                  if (actualHome > actualAway) actualOutcome = "home";
                  if (actualAway > actualHome) actualOutcome = "away";

                  const outcomes = prediction.outcomeProbabilities;
                  let predictedOutcome = null;

                  if (outcomes) {
                    const home = Number(
                      outcomes.home ?? outcomes.homeWin ?? 0
                    );
                    const draw = Number(
                      outcomes.draw ?? outcomes.drawProbability ?? 0
                    );
                    const away = Number(
                      outcomes.away ?? outcomes.awayWin ?? 0
                    );

                    if ([home, draw, away].every(Number.isFinite)) {
                      predictedOutcome = "home";
                      if (draw > home && draw >= away) predictedOutcome = "draw";
                      if (away > home && away > draw) predictedOutcome = "away";
                    }
                  }

                  prediction.status = "settled";
                  prediction.actualScore = {
                    home: actualHome,
                    away: actualAway
                  };
                  prediction.exactScoreHit =
                    topPick?.home === actualHome &&
                    topPick?.away === actualAway;
                  prediction.topThreeHit = topThreeHit;
                  prediction.actualOutcome = actualOutcome;
                  prediction.predictedOutcome = predictedOutcome;
                  prediction.outcomeHit = predictedOutcome
                    ? predictedOutcome === actualOutcome
                    : null;
                  prediction.settledAt = new Date().toISOString();

                  await env.BOBLAD_PREDICTIONS.put(
                    item.name,
                    JSON.stringify(prediction)
                  );
                }
              }
            }
          }

          predictions.push(prediction);
        } catch (e) {}
      }

      const settled = predictions.filter(p => p.status === "settled");
      const pending = predictions.filter(p => p.status !== "settled");
      const exactHits = settled.filter(p => p.exactScoreHit === true).length;
      const topThreeHits = settled.filter(p => p.topThreeHit === true).length;
      const outcomeRecords = settled.filter(p => p.outcomeHit !== null);
      const outcomeHits = outcomeRecords.filter(p => p.outcomeHit === true).length;

      const percentage = (hits, total) =>
        total ? Number((hits / total * 100).toFixed(1)) : 0;

      return reply({
        success: true,
        summary: {
          totalPredictions: predictions.length,
          settledMatches: settled.length,
          pendingMatches: pending.length,
          exactScoreHits: exactHits,
          exactScoreAccuracy: percentage(exactHits, settled.length),
          topThreeScoreHits: topThreeHits,
          topThreeScoreAccuracy: percentage(topThreeHits, settled.length),
          outcomePredictionsChecked: outcomeRecords.length,
          outcomeHits,
          outcomeAccuracy: percentage(outcomeHits, outcomeRecords.length)
        },
        predictions: predictions.sort((a, b) =>
          new Date(b.savedAt) - new Date(a.savedAt)
        )
      });
    }

    if (request.method !== "GET") {
      return reply({ error: "This endpoint does not support this request method." }, 405);
    }

    // =====================================
    // COMPETITION LIST
    // =====================================

    if (url.pathname === "/api/leagues") {
      const result = await sportApi("/leagues", 360);

      if (!result.ok) {
        return reply({
          error: "Could not load competitions",
          details: result.data
        }, result.status || 502);
      }

      const countries = Array.isArray(result.data.data)
        ? result.data.data : [];

      return reply({
        source: "SportAPI",
        cached: result.cached,
        totalCountries: countries.length,
        competitions: countries
      });
    }

    // =====================================
    // COMPETITION DETAILS
    // =====================================

    const competitionMatch = url.pathname.match(/^\/api\/leagues\/(\d+)$/);

    if (competitionMatch) {
      const result = await sportApi(
        "/leagues/" + encodeURIComponent(competitionMatch[1]),
        180
      );

      if (!result.ok) {
        return reply({
          error: "Could not load selected competition",
          details: result.data
        }, result.status || 502);
      }

      return reply({
        source: "SportAPI",
        cached: result.cached,
        competition: result.data
      });
    }

    // =====================================
    // TEAM SEARCH
    // =====================================

    if (url.pathname === "/api/teams") {
      const search = url.searchParams.get("search")?.trim();

      if (!search) return reply({ error: "Enter a team name" }, 400);

      const typedSlug = makeSlug(search);
      const slug = aliases[typedSlug] || typedSlug;

      const result = await sportApi(
        "/teams/slug/" + encodeURIComponent(slug),
        360
      );

      if (!result.ok) {
        return reply({
          error: "Team lookup failed. Check the team's official name and try again.",
          details: result.data.error || result.data.message || result.data,
          searched: slug
        }, result.status || 502);
      }

      const team = result.data.team;

      if (!team || !team.id) {
        return reply({ error: "Team was not found", searched: slug }, 404);
      }

      return reply({
        response: [{
          team: { id: team.id, name: team.name, logo: "" },
          country: team.country || ""
        }],
        cached: result.cached,
        source: "SportAPI",
        note: "Team lookup uses an exact team slug."
      });
    }

    // =====================================
    // SHARED LEAGUE STANDINGS LOADER
    // =====================================

    async function loadLeague(teamId) {
      const teamResult = await sportApi(
        "/teams/" + encodeURIComponent(teamId), 360
      );

      if (!teamResult.ok) {
        return {
          error: "Could not load team information",
          status: teamResult.status || 502,
          details: teamResult.data
        };
      }

      const team = teamResult.data.team || {};
      const leagueId = team.league_id || team.league?.id;

      if (!leagueId) {
        return {
          error: "No league information is available for this team",
          status: 404
        };
      }

      const standingsResult = await sportApi(
        "/standings/" + encodeURIComponent(leagueId), 180
      );

      if (!standingsResult.ok) {
        return {
          error: "Could not load league standings",
          status: standingsResult.status || 502,
          details: standingsResult.data
        };
      }

      const standings = standingsResult.data;
      let rows = Array.isArray(standings.data) ? [...standings.data] : [];

      if (Array.isArray(standings.groups)) {
        for (const group of standings.groups) {
          const groupRows = Array.isArray(group.data)
            ? group.data
            : Array.isArray(group.table) ? group.table : [];
          rows.push(...groupRows);
        }
      }

      const uniqueRows = [...new Map(
        rows.filter(row => row.team?.id != null)
          .map(row => [String(row.team.id), row])
      ).values()];

      return {
        team, leagueId, standings, uniqueRows,
        teamResult, standingsResult
      };
    }

    // =====================================
    // SEASON STATISTICS
    // =====================================

    if (url.pathname === "/api/season") {
      const teamId = url.searchParams.get("teamId");

      if (!teamId || !/^\d+$/.test(teamId)) {
        return reply({ error: "A valid teamId is required" }, 400);
      }

      const loaded = await loadLeague(teamId);

      if (loaded.error) {
        return reply({
          error: loaded.error,
          details: loaded.details
        }, loaded.status);
      }

      const teamRow = loaded.uniqueRows.find(
        row => String(row.team?.id) === String(teamId)
      );

      if (!teamRow) {
        return reply({
          error: "This team was not found in its current league standings",
          team: loaded.team.name || "",
          league: loaded.standings.league?.name || "",
          season: loaded.standings.season || ""
        }, 404);
      }

      return reply({
        source: "SportAPI",
        cached: loaded.teamResult.cached && loaded.standingsResult.cached,
        team: { id: loaded.team.id, name: loaded.team.name },
        league: loaded.standings.league?.name || "",
        season: loaded.standings.season || "",
        statistics: {
          position: teamRow.position ?? null,
          played: teamRow.played ?? null,
          won: teamRow.won ?? null,
          drawn: teamRow.draw ?? null,
          lost: teamRow.lost ?? null,
          goalsFor: teamRow.goals_for ?? null,
          goalsAgainst: teamRow.goals_against ?? null,
          goalDifference: teamRow.goal_difference ?? null,
          points: teamRow.points ?? null,
          form: teamRow.form ?? ""
        }
      });
    }

    // =====================================
    // LEAGUE AVERAGE STATISTICS
    // =====================================

    if (url.pathname === "/api/league-average") {
      const teamId = url.searchParams.get("teamId");

      if (!teamId || !/^\d+$/.test(teamId)) {
        return reply({ error: "A valid teamId is required" }, 400);
      }

      const loaded = await loadLeague(teamId);

      if (loaded.error) {
        return reply({
          error: loaded.error,
          details: loaded.details
        }, loaded.status);
      }

      const rows = loaded.uniqueRows;
      if (!rows.length) return reply({ error: "No league table data available" }, 404);

      let totalGoals = 0;
      let totalPlayed = 0;
      let totalTeams = 0;

      for (const row of rows) {
        const played = Number(row.played || 0);
        const goalsFor = Number(row.goals_for || 0);

        if (Number.isFinite(played) && Number.isFinite(goalsFor) && played > 0) {
          totalPlayed += played;
          totalGoals += goalsFor;
          totalTeams++;
        }
      }

      if (!totalPlayed) {
        return reply({ error: "Insufficient league statistics" }, 404);
      }

      const estimatedLeagueMatches = totalPlayed / 2;
      const averageGoalsPerMatch = totalGoals / estimatedLeagueMatches;
      const teamRow = rows.find(row => String(row.team?.id) === String(teamId));

      return reply({
        source: "SportAPI",
        cached: loaded.teamResult.cached && loaded.standingsResult.cached,
        team: loaded.team.name || "",
        league: loaded.standings.league?.name || "",
        season: loaded.standings.season || "",
        teamsIncluded: totalTeams,
        totalLeagueGoals: totalGoals,
        estimatedLeagueMatches: Number(estimatedLeagueMatches.toFixed(1)),
        averageGoalsPerMatch: Number(averageGoalsPerMatch.toFixed(2)),
        averageGoalsPerTeamMatch: Number((totalGoals / totalPlayed).toFixed(2)),
        teamStatistics: teamRow ? {
          goalsScored: Number(teamRow.goals_for || 0),
          goalsConceded: Number(teamRow.goals_against || 0),
          matchesPlayed: Number(teamRow.played || 0)
        } : null,
        note: "League averages use available standings. Separate home and away averages require match-level venue statistics."
      });
    }

    // =====================================
    // HEAD-TO-HEAD HISTORY
    // =====================================

    if (url.pathname === "/api/h2h") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (
        !homeId || !awayId ||
        !/^\d+$/.test(homeId) || !/^\d+$/.test(awayId) ||
        homeId === awayId
      ) {
        return reply({
          error: "Two different valid team IDs are required"
        }, 400);
      }

      const [homeResult, awayResult] = await Promise.all([
        sportApi("/teams/" + encodeURIComponent(homeId), 360),
        sportApi("/teams/" + encodeURIComponent(awayId), 360)
      ]);

      if (!homeResult.ok || !awayResult.ok) {
        return reply({
          error: "Could not load head-to-head match history",
          homeError: homeResult.ok ? null : homeResult.data,
          awayError: awayResult.ok ? null : awayResult.data
        }, 502);
      }

      const allMatches = [
        ...(homeResult.data.matches || homeResult.data.results || []),
        ...(awayResult.data.matches || awayResult.data.results || [])
      ];

      const unique = new Map();
      for (const match of allMatches) {
        if (match.id != null) unique.set(String(match.id), match);
      }

      const meetings = [...unique.values()].filter(match => {
        const status = String(match.status || "").toUpperCase();
        const completed = ["FT", "AET", "PEN", "PENS"].includes(status);
        const homeIsSelected =
          String(match.home_id) === String(homeId) &&
          String(match.away_id) === String(awayId);
        const awayIsSelected =
          String(match.home_id) === String(awayId) &&
          String(match.away_id) === String(homeId);

        return completed && (homeIsSelected || awayIsSelected) &&
          match.home_score != null && match.away_score != null;
      }).sort((a, b) =>
        new Date(b.date || b.datetime || 0) -
        new Date(a.date || a.datetime || 0)
      ).slice(0, 5);

      let homeWins = 0, awayWins = 0, draws = 0;
      let homeGoals = 0, awayGoals = 0;

      const results = meetings.map(match => {
        const homeIsSelected = String(match.home_id) === String(homeId);
        const hg = Number(match.home_score);
        const ag = Number(match.away_score);

        if (homeIsSelected) {
          homeGoals += hg;
          awayGoals += ag;
        } else {
          homeGoals += ag;
          awayGoals += hg;
        }

        if (hg === ag) draws++;
        else if ((homeIsSelected && hg > ag) || (!homeIsSelected && ag > hg)) homeWins++;
        else awayWins++;

        return {
          date: match.date || match.datetime || "",
          homeTeam: match.home_team || "Home team",
          awayTeam: match.away_team || "Away team",
          homeScore: hg,
          awayScore: ag
        };
      });

      return reply({
        source: "SportAPI",
        homeTeam: homeResult.data.team?.name || "Home team",
        awayTeam: awayResult.data.team?.name || "Away team",
        matchesFound: results.length,
        homeWins, awayWins, draws, homeGoals, awayGoals,
        averageGoals: results.length
          ? Number(((homeGoals + awayGoals) / results.length).toFixed(2))
          : null,
        meetings: results,
        note: "Based on completed head-to-head matches available in the teams' returned results. Coverage may be limited."
      });
    }

    // =====================================
    // TEAM FORM
    // =====================================

    if (url.pathname === "/api/form") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (
        !homeId || !awayId ||
        !/^\d+$/.test(homeId) || !/^\d+$/.test(awayId)
      ) {
        return reply({ error: "Two valid team IDs are required" }, 400);
      }

      if (homeId === awayId) {
        return reply({ error: "Choose two different teams" }, 400);
      }

      const [homeResult, awayResult] = await Promise.all([
        sportApi("/teams/" + encodeURIComponent(homeId), 60),
        sportApi("/teams/" + encodeURIComponent(awayId), 60)
      ]);

      if (!homeResult.ok) {
        return reply({
          error: "Home team data request failed",
          details: homeResult.data.error || homeResult.data
        }, homeResult.status || 502);
      }

      if (!awayResult.ok) {
        return reply({
          error: "Away team data request failed",
          details: awayResult.data.error || awayResult.data
        }, awayResult.status || 502);
      }

      const homeTeam = homeResult.data.team || {};
      const awayTeam = awayResult.data.team || {};

      function completedMatches(payload, teamId) {
        const matches = Array.isArray(payload.matches)
          ? payload.matches
          : Array.isArray(payload.results) ? payload.results : [];

        return matches.filter(match =>
          ["FT", "AET", "PENS", "PEN"].includes(
            String(match.status || "").toUpperCase()
          )
        ).sort((a, b) =>
          new Date(b.date || b.datetime || 0) -
          new Date(a.date || a.datetime || 0)
        ).slice(0, 5).map(match => {
          const homeIdValue = Number(
            match.home_id ??
            (match.home_slug === (payload.team || {}).slug ? teamId : NaN)
          );
          const awayIdValue = Number(
            match.away_id ??
            (match.away_slug === (payload.team || {}).slug ? teamId : NaN)
          );

          return {
            fixture: {
              id: match.id,
              date: match.date || match.datetime || "",
              timestamp: match.kickoff_utc
                ? Math.floor(new Date(match.kickoff_utc).getTime() / 1000)
                : null,
              status: {
                short: String(match.status || "FT").toUpperCase(),
                long: match.status || "Full Time"
              }
            },
            league: { name: match.league_name || "" },
            teams: {
              home: {
                id: Number.isFinite(homeIdValue) ? homeIdValue : null,
                name: match.home_team || "Home team"
              },
              away: {
                id: Number.isFinite(awayIdValue) ? awayIdValue : null,
                name: match.away_team || "Away team"
              }
            },
            goals: {
              home: match.home_score,
              away: match.away_score
            },
            score: { halftime: { home: null, away: null } }
          };
        });
      }

      return reply({
        season: new Date().getUTCFullYear(),
        home: completedMatches(homeResult.data, homeId),
        away: completedMatches(awayResult.data, awayId),
        teams: {
          home: {
            id: homeTeam.id || Number(homeId),
            name: homeTeam.name || "Home team"
          },
          away: {
            id: awayTeam.id || Number(awayId),
            name: awayTeam.name || "Away team"
          }
        },
        cached: homeResult.cached && awayResult.cached,
        source: "SportAPI",
        note: "Half-time scores are not included in this team-results response."
      });
    }

    // =====================================
    // FIXTURES FOR A SELECTED DATE
    // =====================================

    const fixturesDateMatch = url.pathname.match(
      /^\/api\/fixtures\/date\/(\d{4}-\d{2}-\d{2})$/
    );

    if (fixturesDateMatch) {
      const date = fixturesDateMatch[1];
      if (!validDate(date)) {
        return reply({ error: "Invalid date. Use YYYY-MM-DD." }, 400);
      }

      const result = await sportApi(
        "/fixtures/date/" + encodeURIComponent(date), 0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load fixtures for this date",
          details: result.data
        }, result.status || 502);
      }

      const payload = result.data;
      const fixtures = Array.isArray(payload) ? payload :
        Array.isArray(payload.data) ? payload.data :
        Array.isArray(payload.fixtures) ? payload.fixtures :
        Array.isArray(payload.data?.fixtures) ? payload.data.fixtures : [];

      return reply({
        source: "SportAPI",
        cached: result.cached,
        date,
        total: fixtures.length,
        fixtures,
        raw: payload
      });
    }

    // =====================================
    // TODAY'S LIVE MATCHES
    // =====================================

    if (url.pathname === "/api/live") {
      const date = url.searchParams.get("date") || getTodayDate();

      if (!validDate(date)) {
        return reply({ error: "Invalid date. Use YYYY-MM-DD." }, 400);
      }

      const result = await sportApi(
        "/fixtures/date/" + encodeURIComponent(date), 0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load live fixtures",
          details: result.data
        }, result.status || 502);
      }

      const payload = result.data;
      const fixtures = Array.isArray(payload) ? payload :
        Array.isArray(payload.data) ? payload.data :
        Array.isArray(payload.fixtures) ? payload.fixtures :
        Array.isArray(payload.data?.fixtures) ? payload.data.fixtures : [];

      return reply({
        source: "SportAPI",
        cached: result.cached,
        date,
        total: fixtures.length,
        fixtures,
        raw: payload,
        note: "The date response may include scheduled, live and completed matches. Check each fixture's status."
      });
    }

    // =====================================
    // SINGLE MATCH DETAILS
    // =====================================

    const fixtureMatch = url.pathname.match(/^\/api\/fixture\/(\d+)$/);

    if (fixtureMatch) {
      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureMatch[1]), 0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load match details",
          details: result.data
        }, result.status || 502);
      }

      return reply({
        source: "SportAPI",
        cached: result.cached,
        fixtureId: fixtureMatch[1],
        fixture: result.data
      });
    }

    // =====================================
    // MATCH EVENTS
    // =====================================

    const fixtureEventsMatch = url.pathname.match(
      /^\/api\/fixture\/(\d+)\/events$/
    );

    if (fixtureEventsMatch) {
      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureEventsMatch[1]) + "/events",
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load match events",
          details: result.data
        }, result.status || 502);
      }

      return reply({
        source: "SportAPI",
        cached: result.cached,
        fixtureId: fixtureEventsMatch[1],
        events: result.data
      });
    }

    // =====================================
    // MATCH STATISTICS
    // =====================================

    const fixtureStatsMatch = url.pathname.match(
      /^\/api\/fixture\/(\d+)\/stats$/
    );

    if (fixtureStatsMatch) {
      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureStatsMatch[1]) + "/stats",
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Match statistics are unavailable",
          details: result.data
        }, result.status || 502);
      }

      return reply({
        source: "SportAPI",
        cached: result.cached,
        fixtureId: fixtureStatsMatch[1],
        statistics: result.data
      });
    }

    return reply({ error: "Endpoint not found" }, 404);
  }
};
