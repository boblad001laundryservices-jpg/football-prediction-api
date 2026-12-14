
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    const reply = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          ...cors,
          "Content-Type": "application/json"
        }
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    if (request.method !== "GET") {
      return reply({ error: "Only GET requests are allowed" }, 405);
    }

    const url = new URL(request.url);

    if (url.pathname === "/") {
      return reply({
        status: "online",
        service: "bob_lad Football Prediction API",
        version: "11.0-live-support"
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
        url.origin + "/__sportapi_cache?url=" +
        encodeURIComponent(apiUrl)
      );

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

      try {
        const response = await fetch(apiUrl, {
          headers: {
            "X-Api-Key": apiKey,
            "Accept": "application/json"
          }
        });

        const data = await response.json();

        if (!response.ok || data.success === false) {
          return {
            ok: false,
            status: response.status,
            data
          };
        }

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

        return {
          ok: true,
          data,
          cached: false
        };
      } catch (e) {
        return {
          ok: false,
          status: 502,
          data: { error: "Could not contact SportAPI" }
        };
      }
    }

    function makeSlug(value) {
      return value
        .normalize("NFD")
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
      const leagueId = competitionMatch[1];

      const result = await sportApi(
        "/leagues/" + encodeURIComponent(leagueId),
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

      if (!search) {
        return reply({ error: "Enter a team name" }, 400);
      }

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
        return reply({
          error: "Team was not found",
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
        source: "SportAPI",
        note: "Team lookup uses an exact team slug."
      });
    }

    // =====================================
    // SHARED LEAGUE STANDINGS LOADER
    // =====================================

    async function loadLeague(teamId) {
      const teamResult = await sportApi(
        "/teams/" + encodeURIComponent(teamId),
        360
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
        "/standings/" + encodeURIComponent(leagueId),
        180
      );

      if (!standingsResult.ok) {
        return {
          error: "Could not load league standings",
          status: standingsResult.status || 502,
          details: standingsResult.data
        };
      }

      const standings = standingsResult.data;

      let rows = Array.isArray(standings.data)
        ? [...standings.data]
        : [];

      if (Array.isArray(standings.groups)) {
        for (const group of standings.groups) {
          const groupRows = Array.isArray(group.data)
            ? group.data
            : Array.isArray(group.table)
              ? group.table
              : [];

          rows.push(...groupRows);
        }
      }

      const uniqueRows = [
        ...new Map(
          rows
            .filter(row => row.team?.id != null)
            .map(row => [String(row.team.id), row])
        ).values()
      ];

      return {
        team,
        leagueId,
        standings,
        uniqueRows,
        teamResult,
        standingsResult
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

      const team = loaded.team;
      const standings = loaded.standings;

      const teamRow = loaded.uniqueRows.find(
        row => String(row.team?.id) === String(teamId)
      );

      if (!teamRow) {
        return reply({
          error: "This team was not found in its current league standings",
          team: team.name || "",
          league: standings.league?.name || "",
          season: standings.season || ""
        }, 404);
      }

      return reply({
        source: "SportAPI",
        cached:
          loaded.teamResult.cached &&
          loaded.standingsResult.cached,
        team: {
          id: team.id,
          name: team.name
        },
        league: standings.league?.name || "",
        season: standings.season || "",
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

      if (!rows.length) {
        return reply({
          error: "No league table data available"
        }, 404);
      }

      let totalGoals = 0;
      let totalPlayed = 0;
      let totalTeams = 0;

      for (const row of rows) {
        const played = Number(row.played || 0);
        const goalsFor = Number(row.goals_for || 0);

        if (
          Number.isFinite(played) &&
          Number.isFinite(goalsFor) &&
          played > 0
        ) {
          totalPlayed += played;
          totalGoals += goalsFor;
          totalTeams++;
        }
      }

      if (!totalPlayed) {
        return reply({
          error: "Insufficient league statistics"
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
        cached:
          loaded.teamResult.cached &&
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
    // HEAD-TO-HEAD HISTORY
    // =====================================

    if (url.pathname === "/api/h2h") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (
        !homeId || !awayId ||
        !/^\d+$/.test(homeId) ||
        !/^\d+$/.test(awayId) ||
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
        if (match.id != null) {
          unique.set(String(match.id), match);
        }
      }

      const meetings = [...unique.values()]
        .filter(match => {
          const status = String(match.status || "").toUpperCase();
          const completed = ["FT", "AET", "PEN", "PENS"].includes(status);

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
        })
        .sort((a, b) =>
          new Date(b.date || b.datetime || 0) -
          new Date(a.date || a.datetime || 0)
        )
        .slice(0, 5);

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

      if (
        !homeId || !awayId ||
        !/^\d+$/.test(homeId) ||
        !/^\d+$/.test(awayId)
      ) {
        return reply({
          error: "Two valid team IDs are required"
        }, 400);
      }

      if (homeId === awayId) {
        return reply({
          error: "Choose two different teams"
        }, 400);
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
          : Array.isArray(payload.results)
            ? payload.results
            : [];

        return matches
          .filter(match =>
            ["FT", "AET", "PENS", "PEN"].includes(
              String(match.status || "").toUpperCase()
            )
          )
          .sort((a, b) =>
            new Date(b.date || b.datetime || 0) -
            new Date(a.date || a.datetime || 0)
          )
          .slice(0, 5)
          .map(match => {
            const homeIdValue = Number(
              match.home_id ??
              (match.home_slug === (payload.team || {}).slug
                ? teamId
                : NaN)
            );

            const awayIdValue = Number(
              match.away_id ??
              (match.away_slug === (payload.team || {}).slug
                ? teamId
                : NaN)
            );

            return {
              fixture: {
                id: match.id,
                date: match.date || match.datetime || "",
                timestamp: match.kickoff_utc
                  ? Math.floor(
                      new Date(match.kickoff_utc).getTime() / 1000
                    )
                  : null,
                status: {
                  short: String(match.status || "FT").toUpperCase(),
                  long: match.status || "Full Time"
                }
              },
              league: {
                name: match.league_name || ""
              },
              teams: {
                home: {
                  id: Number.isFinite(homeIdValue)
                    ? homeIdValue
                    : null,
                  name: match.home_team || "Home team"
                },
                away: {
                  id: Number.isFinite(awayIdValue)
                    ? awayIdValue
                    : null,
                  name: match.away_team || "Away team"
                }
              },
              goals: {
                home: match.home_score,
                away: match.away_score
              },
              score: {
                halftime: {
                  home: null,
                  away: null
                }
              }
            };
          });
      }

      const homeMatches = completedMatches(
        homeResult.data,
        homeId
      );

      const awayMatches = completedMatches(
        awayResult.data,
        awayId
      );

      return reply({
        season: new Date().getUTCFullYear(),
        home: homeMatches,
        away: awayMatches,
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
    // LIVE MATCHES — TODAY'S FIXTURES
    // =====================================

    function getTodayDate() {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(new Date());

      const values = {};

      for (const part of parts) {
        values[part.type] = part.value;
      }

      return `${values.year}-${values.month}-${values.day}`;
    }

    function validDate(value) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
      }

      const date = new Date(`${value}T00:00:00Z`);

      return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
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
          error: "Could not load fixtures for this date",
          details: result.data
        }, result.status || 502);
      }

      const payload = result.data;

      const fixtures = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.data)
          ? payload.data
          : Array.isArray(payload.fixtures)
            ? payload.fixtures
            : Array.isArray(payload.data?.fixtures)
              ? payload.data.fixtures
              : [];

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
          error: "Could not load live fixtures",
          details: result.data
        }, result.status || 502);
      }

      const payload = result.data;

      const fixtures = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.data)
          ? payload.data
          : Array.isArray(payload.fixtures)
            ? payload.fixtures
            : Array.isArray(payload.data?.fixtures)
              ? payload.data.fixtures
              : [];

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

    const fixtureMatch = url.pathname.match(
      /^\/api\/fixture\/(\d+)$/
    );

    if (fixtureMatch) {
      const fixtureId = fixtureMatch[1];

      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureId),
        0.5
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
        fixtureId,
        fixture: result.data
      });
    }

    // =====================================
    // MATCH EVENTS
    // Goals, cards and substitutions
    // =====================================

    const fixtureEventsMatch = url.pathname.match(
      /^\/api\/fixture\/(\d+)\/events$/
    );

    if (fixtureEventsMatch) {
      const fixtureId = fixtureEventsMatch[1];

      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureId) + "/events",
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
        fixtureId,
        events: result.data
      });
    }

    // =====================================
    // MATCH STATISTICS
    // Shots, saves and other available stats
    // =====================================

    const fixtureStatsMatch = url.pathname.match(
      /^\/api\/fixture\/(\d+)\/stats$/
    );

    if (fixtureStatsMatch) {
      const fixtureId = fixtureStatsMatch[1];

      const result = await sportApi(
        "/fixtures/" + encodeURIComponent(fixtureId) + "/stats",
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
        fixtureId,
        statistics: result.data
      });
    }

    // =====================================
    // UNKNOWN ENDPOINT
    // =====================================

    return reply({
      error: "Endpoint not found"
    }, 404);
  }
};
