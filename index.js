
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

    if (!env.API_FOOTBALL_KEY) {
      return reply({ error: "API key is missing" }, 500);
    }

    const url = new URL(request.url);
    const cache = caches.default;

    async function apiRequest(apiUrl, cacheMinutes) {
      const cacheKey = new Request(
        url.origin + "/__cache?url=" + encodeURIComponent(apiUrl)
      );

      try {
        const cached = await cache.match(cacheKey);
        if (cached) {
          return {
            data: await cached.json(),
            cached: true
          };
        }
      } catch (e) {}

      try {
        const response = await fetch(apiUrl, {
          headers: {
            "x-apisports-key": env.API_FOOTBALL_KEY
          }
        });

        const data = await response.json();

        if (!response.ok ||
            (data.errors && Object.keys(data.errors).length > 0)) {
          return { error: true, data };
        }

        try {
          await cache.put(
            cacheKey,
            new Response(JSON.stringify(data), {
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": `public, max-age=${cacheMinutes * 60}`
              }
            })
          );
        } catch (e) {}

        return { data, cached: false };

      } catch (e) {
        return {
          error: true,
          data: {
            errors: {
              message: "Unable to contact football data service"
            }
          }
        };
      }
    }

    if (url.pathname === "/") {
      return reply({
        status: "online",
        service: "bob_lad Football Prediction API",
        version: "5.0"
      });
    }

    if (url.pathname === "/api/teams") {
      const search = url.searchParams.get("search")?.trim();

      if (!search) {
        return reply({ error: "Enter a team name" }, 400);
      }

      const result = await apiRequest(
        "https://v3.football.api-sports.io/teams?search=" +
        encodeURIComponent(search),
        360
      );

      if (result.error) {
        return reply({
          error: "Team search failed",
          details: result.data.errors || result.data
        }, 429);
      }

      return reply({
        response: result.data.response || [],
        cached: result.cached
      });
    }

    if (url.pathname === "/api/form") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (!homeId || !awayId) {
        return reply({
          error: "Both homeId and awayId are required"
        }, 400);
      }

      const today = new Date();

      // Football season normally starts around July.
      const season = today.getUTCMonth() >= 6
        ? today.getUTCFullYear()
        : today.getUTCFullYear() - 1;

      const fromDate = new Date(today);
      fromDate.setUTCDate(fromDate.getUTCDate() - 180);

      const from = fromDate.toISOString().slice(0, 10);
      const to = today.toISOString().slice(0, 10);

      async function getForm(teamId) {
        const apiUrl =
          "https://v3.football.api-sports.io/fixtures?team=" +
          encodeURIComponent(teamId) +
          "&from=" + from +
          "&to=" + to +
          "&season=" + season;

        const result = await apiRequest(apiUrl, 60);

        if (result.error) return result;

        const completed = (result.data.response || [])
          .filter(match =>
            ["FT", "AET", "PEN"].includes(
              match.fixture.status.short
            )
          )
          .sort((a, b) =>
            new Date(b.fixture.date) - new Date(a.fixture.date)
          )
          .slice(0, 5);

        return {
          data: { response: completed },
          cached: result.cached
        };
      }

      // Request teams one after another.
      const home = await getForm(homeId);

      if (home.error) {
        return reply({
          error: "Home team data request failed",
          home: home.data.errors || home.data
        }, 429);
      }

      const away = await getForm(awayId);

      if (away.error) {
        return reply({
          error: "Away team data request failed",
          away: away.data.errors || away.data
        }, 429);
      }

      return reply({
        season,
        home: home.data.response || [],
        away: away.data.response || [],
        cached: home.cached && away.cached
      });
    }

    return reply({ error: "Endpoint not found" }, 404);
  }
};
