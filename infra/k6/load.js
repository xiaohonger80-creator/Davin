// k6 load test — same scenario and thresholds as scripts/load-test.ts (Node fallback).
//   k6 run -e BASE_URL=https://staging.example.com infra/k6/load.js
//   (optional) -e SESSION_COOKIE="kvaos_session=..." for signed-in API reads with a TEST account.
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = (__ENV.BASE_URL || "http://localhost:3100").replace(/\/$/, "");
const COOKIE = __ENV.SESSION_COOKIE;

export const options = {
  scenarios: {
    browse: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "30s", target: 20 }, { duration: "1m", target: 50 }, { duration: "30s", target: 0 }] },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:page}": ["p(95)<800"],
    "http_req_duration{kind:health}": ["p(95)<300"],
    "http_req_duration{kind:api}": ["p(95)<800"],
  },
};

const PAGES = ["/", "/en", "/pricing", "/gallery", "/features/davin-agent", "/blog", "/faq", "/legal/terms"];

export default function () {
  const page = PAGES[Math.floor(Math.random() * PAGES.length)];
  check(http.get(`${BASE}${page}`, { tags: { kind: "page" } }), { "page 200": (r) => r.status === 200 });
  check(http.get(`${BASE}/api/health`, { tags: { kind: "health" } }), { "health 200": (r) => r.status === 200 });
  if (COOKIE) {
    check(http.get(`${BASE}/api/usage`, { headers: { Cookie: COOKIE }, tags: { kind: "api" } }), { "api 200": (r) => r.status === 200 });
  }
  sleep(0.2 + Math.random() * 0.3);
}
