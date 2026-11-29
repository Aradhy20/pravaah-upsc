// scripts/verify_live_production_suite.mjs
import https from "https";

const LIVE_BASE_URL = "https://pravaah-upsc.vercel.app";

async function fetchUrl(urlPath, options = {}) {
  const url = `${LIVE_BASE_URL}${urlPath}`;
  return new Promise((resolve) => {
    const req = https.request(
      url,
      {
        method: options.method || "GET",
        headers: {
          "User-Agent": "Pravaah-Live-Auditor/1.0",
          "Accept": "text/html,application/json,*/*",
          ...(options.headers || {}),
        },
        timeout: 10000,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({
            url: urlPath,
            status: res.statusCode,
            headers: res.headers,
            body,
            ok: res.statusCode >= 200 && res.statusCode < 400,
          });
        });
      }
    );

    req.on("error", (err) => {
      resolve({
        url: urlPath,
        status: 0,
        error: err.message,
        body: "",
        ok: false,
      });
    });

    req.on("timeout", () => {
      req.destroy();
      resolve({
        url: urlPath,
        status: 408,
        error: "Timeout (10s)",
        body: "",
        ok: false,
      });
    });

    if (options.body) {
      req.write(typeof options.body === "string" ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

async function runLiveAudit() {
  console.log(`=======================================================`);
  console.log(`🌐 PRAVAAH UPSC: LIVE PRODUCTION ENDPOINT & TASK AUDIT`);
  console.log(`Target: ${LIVE_BASE_URL}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`=======================================================\n`);

  // 1. Pages to probe
  const pages = [
    { path: "/", name: "Homepage" },
    { path: "/login", name: "Student Login" },
    { path: "/register", name: "Student Registration" },
    { path: "/pricing", name: "Pricing & Plans" },
    { path: "/prelims/pyqs", name: "Prelims PYQ Explorer" },
    { path: "/pyqs", name: "PYQ Hub" },
    { path: "/exam-simulator", name: "Exam Simulator" },
    { path: "/csat-coach", name: "CSAT Coach" },
    { path: "/mains", name: "Mains Answer Writing" },
    { path: "/daily-quiz", name: "Daily Prelims Quiz" },
    { path: "/ncert", name: "NCERT Concept Explorer" },
    { path: "/study-planner", name: "Study Planner" },
    { path: "/habits", name: "Habits Tracker" },
    { path: "/revision", name: "Revision Flashcards (Spaced Repetition)" },
    { path: "/sprint-board", name: "Sprint Board" },
    { path: "/topper-copies", name: "Topper Copies Library" },
    { path: "/video-academy", name: "Video Academy" },
    { path: "/map-lab", name: "Interactive Map Lab" },
    { path: "/interview", name: "Interview Guidance" },
    { path: "/current-affairs", name: "Current Affairs Hub" },
    { path: "/syllabus", name: "Syllabus Explorer" },
    { path: "/contact", name: "Contact Us" },
    { path: "/faq", name: "FAQ" },
    { path: "/privacy", name: "Privacy Policy" },
    { path: "/terms", name: "Terms of Service" },
  ];

  console.log(`--- [1/3] VERIFYING LIVE USER-FACING PAGES (25 PAGES) ---`);
  const pageResults = [];
  for (const page of pages) {
    const res = await fetchUrl(page.path);
    const hasHtml = res.body.includes("<html") || res.body.includes("<!DOCTYPE");
    const titleMatch = res.body.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : "N/A";
    const statusMark = res.ok ? "✅ PASS" : "❌ FAIL";
    console.log(`${statusMark} [${res.status}] ${page.name.padEnd(28)} ${page.path} | Title: "${title.slice(0, 35)}"`);
    pageResults.push({ ...page, ...res, title });
  }

  // 2. Public APIs to probe
  const apis = [
    { path: "/api/v1/plans", name: "Active Plans & Pricing", method: "GET" },
    { path: "/api/v1/prelims/years", name: "PYQ Available Years", method: "GET" },
    { path: "/api/v1/prelims/questions?limit=5", name: "Sample Questions Fetch", method: "GET" },
    { path: "/api/v1/search?q=polity", name: "Global Search (Polity)", method: "GET" },
    { path: "/api/v1/syllabus/tree", name: "Syllabus Hierarchy Tree", method: "GET" },
    { path: "/api/v1/ncert/tree", name: "NCERT Chapter Tree", method: "GET" },
    { path: "/api/v1/current-affairs", name: "Current Affairs Articles", method: "GET" },
    { path: "/api/v1/topper-copies", name: "Topper Copies Index", method: "GET" },
    { path: "/api/v1/videos", name: "Video Academy Lessons", method: "GET" },
    { path: "/api/v1/interview/questions", name: "Interview Questions Index", method: "GET" },
    { path: "/api/v1/map-lab/features", name: "Map Lab Locations Index", method: "GET" },
  ];

  console.log(`\n--- [2/3] VERIFYING LIVE PUBLIC BACKEND APIS (${apis.length} APIS) ---`);
  const apiResults = [];
  for (const api of apis) {
    const res = await fetchUrl(api.path, { method: api.method });
    let json = null;
    let dataSummary = "";
    try {
      json = JSON.parse(res.body);
      if (Array.isArray(json.data)) {
        dataSummary = `data: ${json.data.length} items`;
      } else if (json.data && typeof json.data === "object") {
        dataSummary = `keys: [${Object.keys(json.data).slice(0, 4).join(", ")}]`;
      } else if (json.success !== undefined) {
        dataSummary = `success: ${json.success}`;
      }
    } catch {
      dataSummary = `non-json (${res.body.slice(0, 30)})`;
    }
    const statusMark = res.ok ? "✅ PASS" : "❌ FAIL";
    console.log(`${statusMark} [${res.status}] ${api.name.padEnd(28)} ${api.path} | ${dataSummary}`);
    apiResults.push({ ...api, ...res, json });
  }

  // 3. Live Functional Behaviors (Registration & Auth Edge Cases)
  console.log(`\n--- [3/3] VERIFYING LIVE WORKFLOWS & PROTECTIONS ---`);
  
  // 3a. Duplicate registration check (must return 409, never 500)
  const regConflictRes = await fetchUrl("/api/v1/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fullName: "Test Aspirant",
      email: "aspirant@pravaah.in",
      password: "TestPassword123!",
    }),
  });
  const regConflictOk = regConflictRes.status === 409;
  console.log(`${regConflictOk ? "✅ PASS" : "❌ FAIL"} [${regConflictRes.status}] Registration Conflict Handling (Duplicate Email returns 409)`);

  // 3b. Invalid registration check (must return 400, never 500)
  const regBadRes = await fetchUrl("/api/v1/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fullName: "",
      email: "not-an-email",
      password: "123",
    }),
  });
  const regBadOk = regBadRes.status === 400;
  console.log(`${regBadOk ? "✅ PASS" : "❌ FAIL"} [${regBadRes.status}] Registration Validation (Malformed payload returns 400)`);

  // 3c. Protected Route Rejection (Without Token returns 401, never leaks)
  const protectedRes = await fetchUrl("/api/v1/user/profile", {
    method: "GET",
  });
  const protectedOk = protectedRes.status === 401;
  console.log(`${protectedOk ? "✅ PASS" : "❌ FAIL"} [${protectedRes.status}] Protected Endpoint Security (/api/v1/user/profile returns 401 for unauthenticated request)`);

  // 3d. Payment Order Creation Lock (Must be 403 / 503 or 401 unauthenticated)
  const paymentRes = await fetchUrl("/api/v1/payments/create-order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      planCode: "SUPER_SAVER_COMBO",
      billingInterval: "ANNUAL",
    }),
  });
  const paymentOk = paymentRes.status === 401 || paymentRes.status === 403 || paymentRes.status === 503;
  console.log(`${paymentOk ? "✅ PASS" : "❌ FAIL"} [${paymentRes.status}] Payment Gate Lock (/api/v1/payments/create-order safely blocked)`);

  console.log(`\n=======================================================`);
  const totalChecked = pageResults.length + apiResults.length + 4;
  const totalPassed = pageResults.filter(p => p.ok).length + apiResults.filter(a => a.ok).length + (regConflictOk ? 1 : 0) + (regBadOk ? 1 : 0) + (protectedOk ? 1 : 0) + (paymentOk ? 1 : 0);
  console.log(`📊 LIVE AUDIT SCORE: ${totalPassed} / ${totalChecked} CHECKS PASSED (${Math.round((totalPassed/totalChecked)*100)}%)`);
  console.log(`=======================================================`);
}

runLiveAudit();
