import test from "node:test";
import assert from "node:assert/strict";

import { ageLabel, proxyBadge } from "./professional.js";

test("ageLabel labels unregistered birth years", () => {
  assert.equal(ageLabel(null), "未登记（待本人补录）");
  assert.equal(ageLabel(70), "约 70 岁");
});

test("proxyBadge only marks family-submitted scale records", () => {
  assert.equal(proxyBadge({ on_behalf: false, recorded_by_name: "王阿姨" }), "");
  assert.equal(proxyBadge({ on_behalf: true, recorded_by_name: "王阿姨" }), '<span class="proxy-tag">家属代填 · 王阿姨</span>');
});

test("proxyBadge distinguishes caregiver submissions", () => {
  assert.equal(
    proxyBadge({ on_behalf: true, proxy_role: "caregiver", recorded_by_name: "周护工" }),
    '<span class="proxy-tag">护工代填 · 周护工</span>',
  );
});

test("proxyBadge escapes the submitter name", () => {
  const html = proxyBadge({ on_behalf: true, recorded_by_name: "<script>alert(1)</script>" });
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});
