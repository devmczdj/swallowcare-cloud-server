import test from "node:test";
import assert from "node:assert/strict";
import {
  alertBadge,
  biomarkerRows,
  escape,
  fmt,
  formatApiError,
  dateLabel,
  maskPhone,
  measurement,
  syncLabel,
  timeText,
} from "./utils.js";

test("escape prevents HTML injection", () => {
  assert.equal(escape("<script>alert('x')</script>"), "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
  assert.equal(escape(null), "—");
});

test("fmt and measurement handle missing values", () => {
  assert.equal(fmt(12.345, 1), "12.3");
  assert.equal(fmt(null, 1), "—");
  assert.equal(measurement(null, 2, " s"), "未测");
  assert.equal(measurement(1.85, 2, " s"), "1.85 s");
});

test("syncLabel combines offline, sync status, and abnormal shutdown", () => {
  assert.equal(
    syncLabel({ is_offline_capture: true, sync_status: "unsynced", abnormal_shutdown: true }),
    "离线采集 / 未同步 / 异常断电",
  );
});

test("biomarkerRows marks HFR thresholds and missing readings", () => {
  const html = biomarkerRows(
    {
      biomarkers: [
        { key: "latency_ms", value: 420, abnormal: true },
        { key: "wet_voice_hfr", value: 0.74, abnormal: true },
      ],
    },
    null,
  );
  assert.match(html, /420 ms/);
  assert.match(html, /0\.74/);
  assert.match(html, /高危/);
  assert.match(html, /缺测/);
});

test("alertBadge keeps clinical grade separate from the alert label", () => {
  const html = alertBadge("red", "IV");
  assert.match(html, /IV 级/);
  assert.match(html, /高危/);
  assert.doesNotMatch(html, /红标/);
});

test("maskPhone obscures mainland mobile digits", () => {
  assert.equal(maskPhone("13800136812"), "138****6812");
  assert.equal(maskPhone("联系电话 13912345678"), "联系电话 139****5678");
  assert.equal(maskPhone(""), "—");
});

test("formatApiError handles string detail, 422 arrays, and HTML 502 responses", () => {
  assert.equal(formatApiError(400, { detail: "账号不存在" }), "账号不存在");
  assert.equal(
    formatApiError(422, { detail: [{ loc: ["body", "password"], msg: "String should have at least 6 characters" }] }),
    "输入校验未通过：password: String should have at least 6 characters",
  );
  assert.equal(
    formatApiError(502, null, "<html><body>502 Bad Gateway</body></html>"),
    "服务暂时不可用（HTTP 502），请稍后重试。",
  );
});

test("dateLabel and timeText render UTC instants in Asia/Shanghai", () => {
  assert.equal(dateLabel("2026-12-06T23:30:00Z"), "2026-12-07 07:30");
  assert.equal(timeText("2026-12-06T23:30:00Z"), "2026-12-07 07:30");
});

test("dateLabel and timeText return fallback for nullish, empty, or invalid timestamps", () => {
  for (const blank of [null, undefined, "", "   ", "—", "not-a-date"]) {
    assert.equal(dateLabel(blank), "—");
    assert.equal(timeText(blank), "—");
  }
});
