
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
        new URL("/__cache" + new URL(apiUrl).pathname +
          new URL(apiUrl).search, url.origin).toString()
      );

      const cached = await cache.match(cacheKey);

      if (cached) {
        return {
          data: await cached.json(),
          cached: true
        };
      }

      const response = await fetch(apiUrl, {
        headers: {
          "x-apisports-key": env.API_FOOTBALL_KEY
        }
      });

      const data = await response.json();

      if (!response.ok || data.errors?.rateLimit) {
        return { data, error: true };
      }

      if (!data.errors || Object.keys(data.errors).length === 0) {
        const cacheResponse = new Response(
          JSON.stringify(data),
          {
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": `public, max-age=${cacheMinutes * 60}`
            }
          }
        );

        await cache.put(cacheKey, cacheResponse);
      }

      return { data, cached: false };
    }

    if (url.pathname === "/") {
      return reply({
        status: "online",
        service: "bob_lad Football Prediction API",
        version: "2.0"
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

      return reply(result.data, result.error ? 429 : 200);
    }

    if (url.pathname === "/api/form") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (!homeId || !awayId) {
        return reply({
          error: "Both homeId and awayId are required"
        }, 400);
      }

      async function getForm(teamId) {
        return await apiRequest(
          `https://v3.football.api-sports.io/fixtures?team=${encodeURIComponent(teamId)}&last=5`,
          30
        );
      }

      const [home, away] = await Promise.all([
        getForm(homeId),
        getForm(awayId)
      ]);

      if (home.error || away.error) {
        return reply({
          error: "Football data service is temporarily unavailable. Please wait and try again.",
          home: home.data?.errors || {},
          away: away.data?.errors || {}
        }, 429);
      }

      if (
        home.data.errors &&
        Object.keys(home.data.errors).length > 0
      ) {
        return reply({ error: home.data.errors }, 502);
      }

      if (
        away.data.errors &&
        Object.keys(away.data.errors).length > 0
      ) {
        return reply({ error: away.data.errors }, 502);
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
