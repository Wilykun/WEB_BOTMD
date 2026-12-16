// Cloudflare Worker relay: botmd.my.id -> tunnel web jadibot
// Dipasang sebagai Worker "botmd-tunnel" dengan route:
//   botmd.my.id/*
//   www.botmd.my.id/*
// Menghindari Error 525 (sertifikat origin tunnel tidak cocok dengan botmd.my.id).
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = "https://botmd.dpvgvss7dewm.opentunnel.xyz" + url.pathname + url.search;
    const init = {
      method: request.method,
      headers: request.headers,
      redirect: "manual",
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }
    return fetch(target, init);
  },
};
