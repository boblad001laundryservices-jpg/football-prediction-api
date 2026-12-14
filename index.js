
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

      let response;
      let data;

      try {
        response = await fetch(apiUrl, {
          headers: {
            "x-apisports-key": env.API_FOOTBALL_KEY
          }
        });

        data = await response.json();
      } catch (e) {
        return {
          error: true,
          data: { errors: { message: "Unable to contact football data service" } }
        };
      }

      if (
        !response.ok ||
        (data.errors && Object.keys(data.errors).length > 0)
      ) {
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
    }

    if (url.pathname === "/") {
      return reply({
        status: "online",
        service: "bob_lad Football Prediction API",
        version: "4.0"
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
          error: "Football data service is temporarily unavailable.",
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

      // Request a date range instead of the unsupported last parameter.
      const today = new Date();
      const fromDate = new Date(today);
      fromDate.setUTCDate(fromDate.getUTCDate() - 180);

      const formatDate = date => date.toISOString().slice(0, 10);
      const from = formatDate(fromDate);
      const to = formatDate(today);

      async function getForm(teamId) {
        const apiUrl =
          "https://v3.football.api-sports.io/fixtures?team=" +
          encodeURIComponent(teamId) +
          "&from=" + from +
          "&to=" + to;

        const result = await apiRequest(apiUrl, 30);

        if (result.error) return result;

        const completed = (result.data.response || [])
          .filter(match =>
            ["FT", "AET", "PEN"].includes(match.fixture.status.short)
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

      const [home, away] = await Promise.all([
        getForm(homeId),
        getForm(awayId)
      ]);

      if (home.error || away.error) {
        return reply({
          error: "Football data service is temporarily unavailable.",
          home: home.data?.errors || {},
          away: away.data?.errors || {}
        }, 429);
      }

      return reply({
        home: home.data.response || [],
        away: away.data.response || [],
        cached: home.cached && away.cached
      });
    }

    return reply({ error: "Endpoint not found" }, 404);
  }
};
