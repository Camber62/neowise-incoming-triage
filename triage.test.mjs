import assert from "node:assert/strict";
import test from "node:test";
import { createTriageServer } from "./server.mjs";

async function withServer(run) {
  const server = createTriageServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await run(port);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

async function post(port, body, { raw = false } = {}) {
  const started = Date.now();
  const response = await fetch(`http://127.0.0.1:${port}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json(),
    elapsed: Date.now() - started,
  };
}

test("сбой модели возвращает ручной разбор и не оставляет черновик", async () => {
  await withServer(async (port) => {
    const cases = ["заявка [error]", "заявка [bad-json]", "заявка [bad-topic]", "заявка [empty-draft]"];
    for (const text of cases) {
      const result = await post(port, { text });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, { status: "manual_review", topic: null, draft: null });
    }

    const timed = await post(port, { text: "где [timeout] доставка" });
    assert.equal(timed.status, 200);
    assert.deepEqual(timed.body, { status: "manual_review", topic: null, draft: null });
    assert.ok(timed.elapsed < 800, `таймаут занял ${timed.elapsed} мс`);
  });
});

test("пустой и битый ввод отклоняется", async () => {
  await withServer(async (port) => {
    for (const body of [{ text: "" }, { text: "   " }, { text: 12 }, {}]) {
      const result = await post(port, body);
      assert.equal(result.status, 400);
      assert.deepEqual(result.body, { status: "invalid_input" });
    }
    const broken = await post(port, "{", { raw: true });
    assert.equal(broken.status, 400);
    assert.deepEqual(broken.body, { status: "invalid_input" });
  });
});

test("корректный ответ модели остаётся черновиком", async () => {
  await withServer(async (port) => {
    const result = await post(port, { text: "Где моя доставка заказа?" });
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "ready");
    assert.equal(result.body.topic, "delivery");
    assert.equal(typeof result.body.draft, "string");
    assert.notEqual(result.body.draft.trim(), "");
  });
});
