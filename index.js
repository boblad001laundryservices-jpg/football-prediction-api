
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store"
    };

    const reply = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, "Content-Type": "application/json" }
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);

    if (url.pathname === "/") {
      return reply({
        status: "online",
        service: "bob_lad Football Prediction API",
        version: "13.0-reliability-upgrade"
      });
    }

    const apiKey = env.SPORTAPI_KEY;

    const cache = caches.default;

    async function sportApi(path, cacheMinutes = 60) {
      if (!apiKey) {
        return {
          ok: false,
          status: 500,
          data: { error: "SPORTAPI_KEY is missing." }
        };
      }

      const apiUrl = "https://sportapi.ai/api" + path;
      const cacheKey = new Request(
        url.origin + "/__sportapi_cache_v2?url=" +
        encodeURIComponent(apiUrl)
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

        let data;
        try {
          data = await response.json();
        } catch (e) {
          return {
            ok: false,
            status: 502,
            data: { error: "SportAPI returned invalid JSON." }
          };
        }

        if (!response.ok || data?.success === false || data?.error) {
          return {
            ok: false,
            status: response.status || 502,
            data
          };
        }

        if (cacheMinutes > 0) {
          try {
            await cache.put(
              cacheKey,
              new Response(JSON.stringify(data), {
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control":
                    `public, max-age=${Math.max(1, Math.floor(cacheMinutes * 60))}`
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
          data: { error: "Could not contact SportAPI." }
        };
      }
    }

    function validId(value) {
      return /^\d+$/.test(String(value ?? ""));
    }

    function validDate(value) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
      const date = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    }

    function validNumber(value, min, max) {
      const number = Number(value);
      return Number.isFinite(number) && number >= min && number <= max;
    }

    function getMatches(data) {
      if (Array.isArray(data)) return data;

      const possible = [
        data?.matches,
        data?.fixtures,
        data?.response,
        data?.data?.matches,
        data?.data?.fixtures,
        data?.data?.response,
        data?.data
      ];

      return possible.find(Array.isArray) || [];
    }

    function extractFixture(payload) {
      const candidates = [
        payload,
        payload?.fixture,
        payload?.data,
        payload?.data?.fixture,
        payload?.result,
        payload?.result?.fixture,
        payload?.response,
        payload?.response?.fixture
      ];

      for (const value of candidates) {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          continue;
        }

        const fixture = value.fixture || value;

        const hasId = fixture.id != null ||
          fixture.fixture_id != null ||
          fixture.fixtureId != null;

        const hasTeams =
          fixture.home_id != null ||
          fixture.home_team_id != null ||
          fixture.home?.id != null ||
          fixture.teams?.home?.id != null;

        if (hasId && hasTeams) return fixture;
      }

      return null;
    }

    function fixtureId(fixture) {
      return fixture?.id ??
        fixture?.fixture_id ??
        fixture?.fixtureId ??
        fixture?.fixture?.id ??
        null;
    }

    function fixtureStatus(fixture) {
      return String(
        fixture?.status?.short ??
        fixture?.status?.code ??
        fixture?.status ??
        fixture?.fixture?.status?.short ??
        fixture?.fixture?.status ??
        fixture?.status_short ??
        ""
      ).trim().toUpperCase();
    }

    function fixtureTeamId(fixture, side) {
      return fixture?.[side + "_id"] ??
        fixture?.[side + "_team_id"] ??
        fixture?.[side]?.id ??
        fixture?.teams?.[side]?.id ??
        fixture?.fixture?.teams?.[side]?.id ??
        null;
    }

    function fixtureTeamName(fixture, side) {
      return fixture?.[side + "_team"] ??
        fixture?.[side + "_name"] ??
        fixture?.[side]?.name ??
        fixture?.teams?.[side]?.name ??
        fixture?.fixture?.teams?.[side]?.name ??
        "";
    }

    function fixtureKickoff(fixture) {
      return fixture?.kickoff_utc ??
        fixture?.kickoff ??
        fixture?.datetime ??
        fixture?.date ??
        fixture?.fixture?.date ??
        "";
    }

    function fixtureScore(fixture, side) {
      const value =
        fixture?.[side + "_score"] ??
        fixture?.goals?.[side] ??
        fixture?.score?.fulltime?.[side] ??
        fixture?.score?.[side] ??
        fixture?.fixture?.goals?.[side];

      if (value === null || value === undefined || value === "") {
        return null;
      }

      const number = Number(value);
      return Number.isInteger(number) && number >= 0 ? number : null;
    }

    function isFinished(status) {
      return [
        "FT", "AET", "PEN", "PENS",
        "FINISHED", "COMPLETED", "FULL_TIME"
      ].includes(status);
    }

    function isLive(status) {
      return [
        "LIVE", "1H", "2H", "HT", "ET",
        "P", "INPLAY", "IN_PLAY",
        "FIRST_HALF", "SECOND_HALF",
        "HALF_TIME", "EXTRA_TIME",
        "BREAK"
      ].includes(status);
    }

    function isCancelled(status) {
      return [
        "CANC", "CANCELLED", "POSTP",
        "POSTPONED", "ABD", "ABANDONED",
        "SUSP", "SUSPENDED", "WO", "AWARDED"
      ].includes(status);
    }

    function makeSlug(value) {
      return String(value).normalize("NFD")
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

    async function readPredictions() {
      if (!env.BOBLAD_PREDICTIONS) {
        throw new Error("BOBLAD_PREDICTIONS KV binding is missing.");
      }

      const predictions = [];
      let cursor;

      // Read multiple KV pages so older prediction history is retained.
      for (let page = 0; page < 10; page++) {
        const options = {
          prefix: "prediction:",
          limit: 1000
        };

        if (cursor) options.cursor = cursor;

        const listing = await env.BOBLAD_PREDICTIONS.list(options);

        for (const item of listing.keys || []) {
          const value = await env.BOBLAD_PREDICTIONS.get(item.name);
          if (!value) continue;

          try {
            const prediction = JSON.parse(value);
            prediction._storageKey = item.name;
            predictions.push(prediction);
          } catch (e) {}
        }

        if (!listing.list_complete && listing.cursor) {
          cursor = listing.cursor;
        } else {
          break;
        }
      }

      return predictions;
    }

    function cleanPredictionForResponse(prediction) {
      const copy = { ...prediction };
      delete copy._storageKey;
      return copy;
    }

    // =====================================
    // PREDICTION SAVE
    // =====================================

    if (
      url.pathname === "/api/predictions" &&
      request.method === "POST"
    ) {
      if (!env.BOBLAD_PREDICTIONS) {
        return reply({
          error: "BOBLAD_PREDICTIONS KV binding is missing."
        }, 500);
      }

      if (!apiKey) {
        return reply({ error: "SPORTAPI_KEY is missing." }, 500);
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

      const fixtureIdValue = String(body.fixtureId || "").trim();
      const homeId = String(body.homeId || "").trim();
      const awayId = String(body.awayId || "").trim();

      if (
        !validId(fixtureIdValue) ||
        !validId(homeId) ||
        !validId(awayId) ||
        homeId === awayId
      ) {
        return reply({
          error: "A valid fixture ID and two different team IDs are required."
        }, 400);
      }

      const suppliedKickoff = body.kickoff || body.date || "";
      const suppliedKickoffTime = new Date(suppliedKickoff).getTime();

      if (!suppliedKickoff ||
          !Number.isFinite(suppliedKickoffTime)) {
        return reply({
          error: "A valid fixture kickoff date and time are required."
        }, 400);
      }

      if (suppliedKickoffTime <= Date.now()) {
        return reply({
          error: "Predictions can only be saved before kickoff."
        }, 400);
      }

      const picks = body.scorePicks ||
        body.topScores ||
        body.correctScores;

      if (!Array.isArray(picks) || picks.length !== 3) {
        return reply({
          error: "Exactly three correct-score predictions are required."
        }, 400);
      }

      const cleanPicks = picks.map(pick => ({
        home: Number(pick.home ?? pick.homeScore),
        away: Number(pick.away ?? pick.awayScore),
        probability: Number(
          pick.probability ?? pick.prob ?? pick.percentage
        )
      }));

      if (cleanPicks.some(pick =>
        !Number.isInteger(pick.home) ||
        !Number.isInteger(pick.away) ||
        pick.home < 0 || pick.away < 0 ||
        pick.home > 15 || pick.away > 15 ||
        !validNumber(pick.probability, 0, 100)
      )) {
        return reply({
          error: "Correct-score predictions have an invalid format."
        }, 400);
      }

      const uniqueScores = new Set(
        cleanPicks.map(p => `${p.home}-${p.away}`)
      );

      if (uniqueScores.size !== 3) {
        return reply({
          error: "The three correct-score predictions must be different."
        }, 400);
      }

      const outcomes = body.outcomeProbabilities || body.outcomes;

      if (
        !outcomes ||
        !validNumber(outcomes.home ?? outcomes.homeWin, 0, 100) ||
        !validNumber(outcomes.draw ?? outcomes.drawProbability, 0, 100) ||
        !validNumber(outcomes.away ?? outcomes.awayWin, 0, 100)
      ) {
        return reply({
          error: "Valid home, draw and away probabilities are required."
        }, 400);
      }

      const expectedGoals = body.expectedGoals;

      if (
        !expectedGoals ||
        !validNumber(expectedGoals.home, 0, 8) ||
        !validNumber(expectedGoals.away, 0, 8)
      ) {
        return reply({
          error: "Valid expected-goals values are required."
        }, 400);
      }

      const key = "prediction:" + fixtureIdValue;

      // Check for an existing record before calling SportAPI.
      const existing = await env.BOBLAD_PREDICTIONS.get(key);

      if (existing) {
        return reply({
          error: "A prediction has already been saved for this fixture.",
          fixtureId: fixtureIdValue
        }, 409);
      }

      // Verify the fixture directly with SportAPI.
      const verified = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureIdValue),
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

      const actualFixtureId = fixtureId(fixture);

      if (
        actualFixtureId !== null &&
        String(actualFixtureId) !== fixtureIdValue
      ) {
        return reply({
          error: "SportAPI returned a different fixture ID."
        }, 409);
      }

      const actualHomeId = String(
        fixtureTeamId(fixture, "home") ?? ""
      );

      const actualAwayId = String(
        fixtureTeamId(fixture, "away") ?? ""
      );

      if (actualHomeId !== homeId || actualAwayId !== awayId) {
        return reply({
          error: "The selected teams do not match this fixture ID."
        }, 409);
      }

      const status = fixtureStatus(fixture);

      if (isFinished(status) || isLive(status)) {
        return reply({
          error: "This match has already started or finished. Prediction was not saved."
        }, 409);
      }

      if (isCancelled(status)) {
        return reply({
          error: "This fixture has been cancelled, postponed or abandoned."
        }, 409);
      }

      const verifiedKickoff = fixtureKickoff(fixture);
      const verifiedKickoffTime = new Date(verifiedKickoff).getTime();

      if (!verifiedKickoff ||
          !Number.isFinite(verifiedKickoffTime)) {
        return reply({
          error: "SportAPI did not provide a valid kickoff time. Prediction was not saved."
        }, 422);
      }

      if (verifiedKickoffTime <= Date.now()) {
        return reply({
          error: "This fixture is no longer upcoming. Prediction was not saved."
        }, 409);
      }

      // Reject a supplied kickoff that differs significantly from the
      // verified fixture. This prevents saving against the wrong date.
      if (Math.abs(verifiedKickoffTime - suppliedKickoffTime) > 5 * 60 * 1000) {
        return reply({
          error: "The submitted kickoff time does not match the verified fixture."
        }, 409);
      }

      // Recheck duplicate immediately before writing.
      const duplicateCheck = await env.BOBLAD_PREDICTIONS.get(key);

      if (duplicateCheck) {
        return reply({
          error: "A prediction has already been saved for this fixture.",
          fixtureId: fixtureIdValue
        }, 409);
      }

      const prediction = {
        fixtureId: fixtureIdValue,
        homeId,
        awayId,
        homeTeam: fixtureTeamName(fixture, "home") ||
          body.homeTeam || "Home team",
        awayTeam: fixtureTeamName(fixture, "away") ||
          body.awayTeam || "Away team",
        competition: body.competition || body.league || "",
        kickoff: new Date(verifiedKickoffTime).toISOString(),
        scorePicks: cleanPicks,
        outcomeProbabilities: {
          home: Number(outcomes.home ?? outcomes.homeWin),
          draw: Number(outcomes.draw ?? outcomes.drawProbability),
          away: Number(outcomes.away ?? outcomes.awayWin)
        },
        expectedGoals: {
          home: Number(expectedGoals.home),
          away: Number(expectedGoals.away)
        },
        savedAt: new Date().toISOString(),
        status: "pending",
        actualScore: null,
        exactScoreHit: null,
        topThreeHit: null,
        actualOutcome: null,
        predictedOutcome: null,
        outcomeHit: null
      };

      try {
        await env.BOBLAD_PREDICTIONS.put(
          key,
          JSON.stringify(prediction)
        );
      } catch (e) {
        return reply({
          error: "The prediction could not be written to storage. Please try again."
        }, 500);
      }

      return reply({
        success: true,
        message: "Prediction saved successfully before kickoff.",
        prediction
      }, 201);
    }

    // =====================================
    // READ SAVED PREDICTIONS
    // =====================================

    if (
      url.pathname === "/api/predictions" &&
      request.method === "GET"
    ) {
      try {
        const predictions = await readPredictions();

        predictions.sort((a, b) =>
          new Date(b.savedAt || 0) - new Date(a.savedAt || 0)
        );

        return reply({
          success: true,
          total: predictions.length,
          predictions: predictions.map(cleanPredictionForResponse)
        });
      } catch (e) {
        return reply({
          error: "Could not read saved predictions.",
          details: e.message
        }, 500);
      }
    }

    // =====================================
    // ACCURACY TRACKER
    // =====================================

    if (
      url.pathname === "/api/predictions/accuracy" &&
      request.method === "GET"
    ) {
      if (!apiKey) {
        return reply({ error: "SPORTAPI_KEY is missing." }, 500);
      }

      try {
        const predictions = await readPredictions();

        for (const prediction of predictions) {
          if (prediction.status === "settled") continue;

          // Cancelled, abandoned and postponed fixtures are not scored.
          if (prediction.status === "void") continue;

          const kickoffTime = new Date(prediction.kickoff || "").getTime();

          // Do not query matches that have not kicked off yet.
          if (!Number.isFinite(kickoffTime) || kickoffTime > Date.now()) {
            continue;
          }

          const result = await sportApi(
            "/fixtures/" + encodeURIComponent(prediction.fixtureId),
            0
          );

          // A failed request must not change the saved prediction.
          if (!result.ok) continue;

          const fixture = extractFixture(result.data);
          if (!fixture) continue;

          const status = fixtureStatus(fixture);

          if (isCancelled(status)) {
            prediction.status = "void";
            prediction.voidReason = "Fixture cancelled, postponed or abandoned.";
            prediction.updatedAt = new Date().toISOString();

            await env.BOBLAD_PREDICTIONS.put(
              prediction._storageKey,
              JSON.stringify(
                Object.fromEntries(
                  Object.entries(prediction).filter(([key]) =>
                    key !== "_storageKey"
                  )
                )
              )
            );

            continue;
          }

          if (!isFinished(status)) continue;

          const actualHome = fixtureScore(fixture, "home");
          const actualAway = fixtureScore(fixture, "away");

          // Never settle a match without two verified full-time scores.
          if (
            actualHome === null ||
            actualAway === null ||
            !Number.isInteger(actualHome) ||
            !Number.isInteger(actualAway)
          ) {
            continue;
          }

          const picks = Array.isArray(prediction.scorePicks)
            ? prediction.scorePicks
            : [];

          if (!picks.length) continue;

          const topPick = picks[0];

          prediction.status = "settled";
          prediction.actualScore = {
            home: actualHome,
            away: actualAway
          };

          // Exact score accuracy means the first/best pick was correct.
          prediction.exactScoreHit =
            Number(topPick.home) === actualHome &&
            Number(topPick.away) === actualAway;

          // Top-three accuracy means any of the three picks was correct.
          prediction.topThreeHit = picks.some(pick =>
            Number(pick.home) === actualHome &&
            Number(pick.away) === actualAway
          );

          let actualOutcome = "draw";
          if (actualHome > actualAway) actualOutcome = "home";
          if (actualAway > actualHome) actualOutcome = "away";

          const outcomes = prediction.outcomeProbabilities || {};
          const homeProbability = Number(
            outcomes.home ?? outcomes.homeWin
          );
          const drawProbability = Number(
            outcomes.draw ?? outcomes.drawProbability
          );
          const awayProbability = Number(
            outcomes.away ?? outcomes.awayWin
          );

          let predictedOutcome = null;

          if (
            [homeProbability, drawProbability, awayProbability]
              .every(Number.isFinite)
          ) {
            predictedOutcome = "home";

            if (
              drawProbability > homeProbability &&
              drawProbability >= awayProbability
            ) {
              predictedOutcome = "draw";
            }

            if (
              awayProbability > homeProbability &&
              awayProbability > drawProbability
            ) {
              predictedOutcome = "away";
            }
          }

          prediction.actualOutcome = actualOutcome;
          prediction.predictedOutcome = predictedOutcome;
          prediction.outcomeHit = predictedOutcome
            ? predictedOutcome === actualOutcome
            : null;

          prediction.settledAt = new Date().toISOString();

          const stored = { ...prediction };
          delete stored._storageKey;

          await env.BOBLAD_PREDICTIONS.put(
            prediction._storageKey,
            JSON.stringify(stored)
          );
        }

        const settled = predictions.filter(
          p => p.status === "settled"
        );

        const pending = predictions.filter(
          p => p.status === "pending"
        );

        const voided = predictions.filter(
          p => p.status === "void"
        );

        const exactHits = settled.filter(
          p => p.exactScoreHit === true
        ).length;

        const topThreeHits = settled.filter(
          p => p.topThreeHit === true
        ).length;

        const outcomeRecords = settled.filter(
          p => typeof p.outcomeHit === "boolean"
        );

        const outcomeHits = outcomeRecords.filter(
          p => p.outcomeHit === true
        ).length;

        const percentage = (hits, total) =>
          total
            ? Number((hits / total * 100).toFixed(1))
            : 0;

        predictions.sort((a, b) =>
          new Date(b.savedAt || 0) - new Date(a.savedAt || 0)
        );

        return reply({
          success: true,
          summary: {
            totalPredictions: predictions.length,
            settledMatches: settled.length,
            pendingMatches: pending.length,
            voidedMatches: voided.length,
            exactScoreHits: exactHits,
            exactScoreAccuracy: percentage(
              exactHits,
              settled.length
            ),
            topThreeScoreHits: topThreeHits,
            topThreeScoreAccuracy: percentage(
              topThreeHits,
              settled.length
            ),
            outcomePredictionsChecked: outcomeRecords.length,
            outcomeHits,
            outcomeAccuracy: percentage(
              outcomeHits,
              outcomeRecords.length
            )
          },
          predictions: predictions.map(cleanPredictionForResponse)
        });
      } catch (e) {
        return reply({
          error: "Could not update prediction accuracy.",
          details: e.message
        }, 500);
      }
    }

    // =====================================
    // ALL REMAINING ROUTES ARE GET ONLY
    // =====================================

    if (request.method !== "GET") {
      return reply({
        error: "This endpoint does not support this request method."
      }, 405);
    }

    if (!apiKey) {
      return reply({ error: "SPORTAPI_KEY is missing." }, 500);
    }

    // =====================================
    // COMPETITIONS
    // =====================================

    if (url.pathname === "/api/leagues") {
      const result = await sportApi("/leagues", 360);

      if (!result.ok) {
        return reply({
          error: "Could not load competitions.",
          details: result.data
        }, result.status || 502);
      }

      const countries = Array.isArray(result.data.data)
        ? result.data.data
        : [];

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

    const competitionMatch = url.pathname.match(
      /^\/api\/leagues\/(\d+)$/
    );

    if (competitionMatch) {
      const result = await sportApi(
        "/leagues/" + encodeURIComponent(competitionMatch[1]),
        180
      );

      if (!result.ok) {
        return reply({
          error: "Could not load selected competition.",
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

      if (!search) {
        return reply({ error: "Enter a team name." }, 400);
      }

      const typedSlug = makeSlug(search);
      const slug = aliases[typedSlug] || typedSlug;

      const result = await sportApi(
        "/teams/slug/" + encodeURIComponent(slug),
        360
      );

      if (!result.ok) {
        return reply({
          error: "Team lookup failed. Check the official team name.",
          details: result.data,
          searched: slug
        }, result.status || 502);
      }

      const team = result.data.team;

      if (!team || !team.id) {
        return reply({
          error: "Team was not found.",
          searched: slug
        }, 404);
      }

      return reply({
        response: [{
          team: {
            id: team.id,
            name: team.name,
            logo: ""
          },
          country: team.country || ""
        }],
        cached: result.cached,
        source: "SportAPI"
      });
    }

    // =====================================
    // SHARED LEAGUE STANDINGS
    // =====================================

    async function loadLeague(teamId, competitionId) {
      if (!validId(teamId) || !validId(competitionId)) return { error: "A valid teamId and selected competitionId are required.", status: 400 };
      const teamResult = await sportApi("/teams/" + encodeURIComponent(teamId), 5);
      if (!teamResult.ok) return { error: "Could not load team information.", status: teamResult.status || 502, details: teamResult.data };
      const team = teamResult.data.team || {};
      const standingsResult = await sportApi("/standings/" + encodeURIComponent(competitionId), 5);
      if (!standingsResult.ok) return { error: "Could not load standings for the selected competition.", status: standingsResult.status || 502, details: standingsResult.data };
      const standings = standingsResult.data;
      const returnedLeagueId = standings.league?.id ?? standings.league_id ?? standings.competition?.id ?? null;
      if (returnedLeagueId == null || String(returnedLeagueId) !== String(competitionId)) return { error: "The standings API did not confirm the exact selected competition ID. Prediction blocked.", status: 409 };
      let rows = Array.isArray(standings.data) ? [...standings.data] : [];
      if (Array.isArray(standings.groups)) for (const group of standings.groups) rows.push(...(Array.isArray(group.data) ? group.data : Array.isArray(group.table) ? group.table : []));
      const uniqueRows = [...new Map(rows.filter(row => row.team?.id != null).map(row => [String(row.team.id), row])).values()];
      if (!uniqueRows.some(row => String(row.team.id) === String(teamId))) return { error: (team.name || "This team") + " is not listed in the selected competition standings. Prediction blocked to avoid using statistics from another league.", status: 409, competition: standings.league?.name || "", competitionId: String(competitionId) };
      return { team, leagueId: String(competitionId), standings, uniqueRows, teamResult, standingsResult };
    }

    // =====================================
    // SEASON STATISTICS
    // =====================================

    if (url.pathname === "/api/season") {
      const teamId = url.searchParams.get("teamId");
      const competitionId = url.searchParams.get("competitionId");

      if (!validId(teamId) || !validId(competitionId)) return reply({ error: "A valid teamId and selected competitionId are required." }, 400);

      const loaded = await loadLeague(teamId, competitionId);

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
          error: "This team was not found in its current league standings.",
          team: loaded.team.name || "",
          league: loaded.standings.league?.name || "",
          season: loaded.standings.season || ""
        }, 404);
      }

      return reply({
        source: "SportAPI",
        competitionId: loaded.leagueId,
        cached: loaded.teamResult.cached &&
          loaded.standingsResult.cached,
        team: {
          id: loaded.team.id,
          name: loaded.team.name
        },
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
    // LEAGUE AVERAGES
    // =====================================

    if (url.pathname === "/api/league-average") {
      const teamId = url.searchParams.get("teamId");
      const competitionId = url.searchParams.get("competitionId");

      if (!validId(teamId) || !validId(competitionId)) return reply({ error: "A valid teamId and selected competitionId are required." }, 400);

      const loaded = await loadLeague(teamId, competitionId);

      if (loaded.error) {
        return reply({
          error: loaded.error,
          details: loaded.details
        }, loaded.status);
      }

      const rows = loaded.uniqueRows;

      if (!rows.length) {
        return reply({
          error: "No league table data available."
        }, 404);
      }

      let totalGoals = 0;
      let totalPlayed = 0;
      let totalTeams = 0;

      for (const row of rows) {
        const played = Number(row.played);
        const goalsFor = Number(row.goals_for);

        if (
          Number.isFinite(played) &&
          Number.isFinite(goalsFor) &&
          played > 0 &&
          goalsFor >= 0
        ) {
          totalPlayed += played;
          totalGoals += goalsFor;
          totalTeams++;
        }
      }

      if (!totalPlayed || !totalTeams) {
        return reply({
          error: "Insufficient league statistics."
        }, 404);
      }

      const estimatedLeagueMatches = totalPlayed / 2;
      const averageGoalsPerMatch =
        totalGoals / estimatedLeagueMatches;

      const teamRow = rows.find(
        row => String(row.team?.id) === String(teamId)
      );

      return reply({
        source: "SportAPI",
        competitionId: loaded.leagueId,
        cached: loaded.teamResult.cached &&
          loaded.standingsResult.cached,
        team: loaded.team.name || "",
        league: loaded.standings.league?.name || "",
        season: loaded.standings.season || "",
        teamsIncluded: totalTeams,
        totalLeagueGoals: totalGoals,
        estimatedLeagueMatches:
          Number(estimatedLeagueMatches.toFixed(1)),
        averageGoalsPerMatch:
          Number(averageGoalsPerMatch.toFixed(2)),
        averageGoalsPerTeamMatch:
          Number((totalGoals / totalPlayed).toFixed(2)),
        teamStatistics: teamRow ? {
          goalsScored: Number(teamRow.goals_for || 0),
          goalsConceded: Number(teamRow.goals_against || 0),
          matchesPlayed: Number(teamRow.played || 0)
        } : null,
        note: "League averages use available standings. Separate home and away averages require match-level venue statistics."
      });
    }

    // =====================================
    // HEAD-TO-HEAD
    // =====================================

    if (url.pathname === "/api/h2h") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (
        !validId(homeId) ||
        !validId(awayId) ||
        homeId === awayId
      ) {
        return reply({
          error: "Two different valid team IDs are required."
        }, 400);
      }

      const [homeResult, awayResult] = await Promise.all([
        sportApi("/teams/" + encodeURIComponent(homeId), 360),
        sportApi("/teams/" + encodeURIComponent(awayId), 360)
      ]);

      if (!homeResult.ok || !awayResult.ok) {
        return reply({
          error: "Could not load head-to-head match history.",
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
        if (match.id != null) {
          unique.set(String(match.id), match);
        }
      }

      const meetings = [...unique.values()].filter(match => {
        const status = String(match.status || "").toUpperCase();
        const completed = isFinished(status);

        const homeIsSelected =
          String(match.home_id) === String(homeId) &&
          String(match.away_id) === String(awayId);

        const awayIsSelected =
          String(match.home_id) === String(awayId) &&
          String(match.away_id) === String(homeId);

        return completed &&
          (homeIsSelected || awayIsSelected) &&
          match.home_score != null &&
          match.away_score != null;
      }).sort((a, b) =>
        new Date(b.date || b.datetime || 0) -
        new Date(a.date || a.datetime || 0)
      ).slice(0, 5);

      let homeWins = 0;
      let awayWins = 0;
      let draws = 0;
      let homeGoals = 0;
      let awayGoals = 0;

      const results = meetings.map(match => {
        const homeIsSelected =
          String(match.home_id) === String(homeId);

        const hg = Number(match.home_score);
        const ag = Number(match.away_score);

        if (homeIsSelected) {
          homeGoals += hg;
          awayGoals += ag;
        } else {
          homeGoals += ag;
          awayGoals += hg;
        }

        if (hg === ag) {
          draws++;
        } else if (
          (homeIsSelected && hg > ag) ||
          (!homeIsSelected && ag > hg)
        ) {
          homeWins++;
        } else {
          awayWins++;
        }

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
        homeWins,
        awayWins,
        draws,
        homeGoals,
        awayGoals,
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
      const competitionId = url.searchParams.get("competitionId");
      if (!validId(homeId) || !validId(awayId) || !validId(competitionId) || homeId === awayId) return reply({ error: "Two different team IDs and a valid selected competitionId are required." }, 400);
      const [homeResult, awayResult] = await Promise.all([
        sportApi("/teams/" + encodeURIComponent(homeId), 5),
        sportApi("/teams/" + encodeURIComponent(awayId), 5)
      ]);
      if (!homeResult.ok || !awayResult.ok) return reply({ error: "Could not load team form.", homeError: homeResult.ok ? null : homeResult.data, awayError: awayResult.ok ? null : awayResult.data }, 502);
      const homeTeam = homeResult.data.team || {};
      const awayTeam = awayResult.data.team || {};
      function completedCompetitionMatches(payload, teamId) {
        const matches = Array.isArray(payload.matches) ? payload.matches : Array.isArray(payload.results) ? payload.results : [];
        const matching = matches.filter(match => {
          const id = match.league_id ?? match.league?.id ?? match.competition_id ?? match.competition?.id ?? null;
          return id != null && String(id) === String(competitionId) && isFinished(String(match.status || "").toUpperCase());
        }).sort((a, b) => new Date(b.date || b.datetime || 0) - new Date(a.date || a.datetime || 0)).slice(0, 5);
        return matching.map(match => {
          const hId = Number(match.home_id ?? (match.home_slug === (payload.team || {}).slug ? teamId : NaN));
          const aId = Number(match.away_id ?? (match.away_slug === (payload.team || {}).slug ? teamId : NaN));
          return {
            fixture: { id: match.id, date: match.date || match.datetime || "", timestamp: match.kickoff_utc ? Math.floor(new Date(match.kickoff_utc).getTime() / 1000) : null, status: { short: String(match.status || "FT").toUpperCase(), long: match.status || "Full Time" } },
            league: { id: String(competitionId), name: match.league_name || "" },
            teams: { home: { id: Number.isFinite(hId) ? hId : null, name: match.home_team || "Home team" }, away: { id: Number.isFinite(aId) ? aId : null, name: match.away_team || "Away team" } },
            goals: { home: match.home_score, away: match.away_score },
            score: { halftime: { home: null, away: null } }
          };
        });
      }
      const homeMatches = completedCompetitionMatches(homeResult.data, homeId);
      const awayMatches = completedCompetitionMatches(awayResult.data, awayId);
      if (!homeMatches.length || !awayMatches.length) return reply({
        error: "Verified recent form is unavailable for both teams in the selected competition. Prediction blocked rather than mixing statistics from other leagues.",
        competitionId: String(competitionId), homeMatchesFound: homeMatches.length, awayMatchesFound: awayMatches.length
      }, 409);

      // Completed fixture details include verified ht_home and ht_away scores.
      // Cache these historical details for 24 hours and fetch each fixture only once.
      const uniqueFixtureIds = [...new Set([...homeMatches, ...awayMatches]
        .map(match => match.fixture?.id)
        .filter(id => id !== null && id !== undefined && String(id) !== ""))];
      const detailResults = await Promise.all(uniqueFixtureIds.map(id =>
        sportApi("/fixtures/" + encodeURIComponent(id), 1440)
      ));
      const halfTimeByFixture = new Map();
      detailResults.forEach((result, index) => {
        if (!result.ok) return;
        const fixture = result.data.fixture || result.data;
        const htHome = fixture.ht_home ?? fixture.halftime_home ?? fixture.score?.halftime?.home ?? null;
        const htAway = fixture.ht_away ?? fixture.halftime_away ?? fixture.score?.halftime?.away ?? null;
        const homeScore = fixture.home_score ?? fixture.goals?.home ?? null;
        const awayScore = fixture.away_score ?? fixture.goals?.away ?? null;
        const values = [htHome, htAway, homeScore, awayScore].map(value =>
          value === null || value === undefined || value === "" ? null : Number(value)
        );
        const valid = values.every(value => Number.isInteger(value) && value >= 0) &&
          values[0] <= values[2] && values[1] <= values[3];
        if (valid) halfTimeByFixture.set(String(uniqueFixtureIds[index]), {
          home: values[0], away: values[1]
        });
      });
      for (const match of [...homeMatches, ...awayMatches]) {
        const halftime = halfTimeByFixture.get(String(match.fixture?.id));
        if (halftime) match.score.halftime = halftime;
      }
      const halfTimeMatchesFound = new Set([...homeMatches, ...awayMatches]
        .filter(match => match.score?.halftime?.home !== null &&
          match.score?.halftime?.home !== undefined &&
          match.score?.halftime?.away !== null &&
          match.score?.halftime?.away !== undefined)
        .map(match => String(match.fixture.id))).size;

      return reply({
        source: "SportAPI", competitionId: String(competitionId),
        home: homeMatches, away: awayMatches,
        teams: { home: { id: homeTeam.id || Number(homeId), name: homeTeam.name || "Home team" }, away: { id: awayTeam.id || Number(awayId), name: awayTeam.name || "Away team" } },
        halfTimeMatchesFound,
        halfTimeMatchesRequested: uniqueFixtureIds.length,
        cached: Boolean(homeResult.cached || awayResult.cached || detailResults.some(result => result.cached)),
        note: "Recent form is filtered to completed matches carrying the exact selected competition ID. Half-time scores are loaded from each completed fixture's detail record when available."
      });
    }

    // =====================================
    // FIXTURES BY DATE
    // =====================================

    const fixturesDateMatch = url.pathname.match(
      /^\/api\/fixtures\/date\/(\d{4}-\d{2}-\d{2})$/
    );

    if (fixturesDateMatch) {
      const date = fixturesDateMatch[1];

      if (!validDate(date)) {
        return reply({
          error: "Invalid date. Use YYYY-MM-DD."
        }, 400);
      }

      const result = await sportApi(
        "/fixtures/date/" + encodeURIComponent(date),
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load fixtures for this date.",
          details: result.data
        }, result.status || 502);
      }

      const fixtures = getMatches(result.data);

      return reply({
        source: "SportAPI",
        cached: result.cached,
        date,
        total: fixtures.length,
        fixtures,
        raw: result.data
      });
    }

    // =====================================
    // LIVE MATCHES
    // =====================================

    if (url.pathname === "/api/live") {
      const date = url.searchParams.get("date") || getTodayDate();

      if (!validDate(date)) {
        return reply({
          error: "Invalid date. Use YYYY-MM-DD."
        }, 400);
      }

      const result = await sportApi(
        "/fixtures/date/" + encodeURIComponent(date),
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load live fixtures.",
          details: result.data
        }, result.status || 502);
      }

      const fixtures = getMatches(result.data);

      return reply({
        source: "SportAPI",
        cached: result.cached,
        date,
        total: fixtures.length,
        fixtures,
        raw: result.data,
        note: "The date response may include scheduled, live and completed matches. Check each fixture's status."
      });
    }

    // =====================================
    // SINGLE FIXTURE
    // =====================================

    const fixtureMatch = url.pathname.match(
      /^\/api\/fixture\/(\d+)$/
    );

    if (fixtureMatch) {
      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureMatch[1]),
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load match details.",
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
        "/fixtures/" +
        encodeURIComponent(fixtureEventsMatch[1]) +
        "/events",
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Could not load match events.",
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
        "/fixtures/" +
        encodeURIComponent(fixtureStatsMatch[1]) +
        "/stats",
        0.5
      );

      if (!result.ok) {
        return reply({
          error: "Match statistics are unavailable.",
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

    return reply({ error: "Endpoint not found." }, 404);
  }
};
