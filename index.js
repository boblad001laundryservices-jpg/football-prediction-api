
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    const url = new URL(request.url);
    const endpoint = url.pathname;

    if (endpoint === "/") {
      return Response.json({
        status: "online",
        service: "Football Prediction API"
      }, { headers: cors });
    }

    if (endpoint === "/api/teams") {
      const search = url.searchParams.get("search");

      if (!search) {
        return Response.json({ error: "Enter a team name" }, {
          status: 400, headers: cors
        });
      }

      const response = await fetch(
        `https://v3.football.api-sports.io/teams?search=${encodeURIComponent(search)}`,
        { headers: { "x-apisports-key": env.API_FOOTBALL_KEY } }
      );

      const data = await response.json();

      return Response.json(data, { headers: cors });
    }

    if (endpoint === "/api/form") {
      const homeId = url.searchParams.get("homeId");
      const awayId = url.searchParams.get("awayId");

      if (!homeId || !awayId) {
        return Response.json({
          error: "Both homeId and awayId are required"
        }, { status: 400, headers: cors });
      }

      async function getForm(teamId) {
        const response = await fetch(
          `https://v3.football.api-sports.io/fixtures?team=${teamId}&last=5`,
          { headers: { "x-apisports-key": env.API_FOOTBALL_KEY } }
        );

        const data = await response.json();
        const matches = (data.response || []).filter(
          m => ["FT", "AET", "PEN"].includes(m.fixture.status.short)
        );

        let scored = 0;
        let conceded = 0;

        for (const match of matches) {
          const isHome = String(match.teams.home.id) === String(teamId);
          scored += isHome ? match.goals.home : match.goals.away;
          conceded += isHome ? match.goals.away : match.goals.home;
        }

        return {
          matches,
          games: matches.length,
          goalsScored: scored,
          goalsConceded: conceded,
          averageScored: matches.length ? scored / matches.length : 0,
          averageConceded: matches.length ? conceded / matches.length : 0
        };
      }

      const [home, away] = await Promise.all([
        getForm(homeId),
        getForm(awayId)
      ]);

      return Response.json({ home, away }, { headers: cors });
    }

    return Response.json({ error: "Endpoint not found" }, {
      status: 404, headers: cors
    });
  }
};
 