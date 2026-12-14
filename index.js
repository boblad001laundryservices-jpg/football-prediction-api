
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
        version: "6.0-sportapi"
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
                "Cache-Control":
                  `public, max-age=${cacheMinutes * 60}`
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
          data: {
            error: "Could not contact SportAPI"
          }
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

    // TEAM SEARCH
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

    // TEAM FORM
    if (url.pathname === "/api/form") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (!homeId || !awayId) {
        return reply({
          error: "Both homeId and awayId are required"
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
            ["FT", "AET", "PENS"].includes(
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

    return reply({
      error: "Endpoint not found"
    }, 404);
  }
};
