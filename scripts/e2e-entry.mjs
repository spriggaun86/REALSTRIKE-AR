// Drives the real entry screen in Chromium. Supabase responses are simulated,
// so this creates no players and does not test the live server settings.
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";

const server = await preview({ preview: { port: 4173, strictPort: true } });
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const userId = "00000000-0000-4000-8000-000000000001";
const user = { id: userId, aud: "authenticated", role: "authenticated", is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const token = [{ alg: "HS256", typ: "JWT" }, { sub: userId, exp: 4102444800 }, "test"].map(v => Buffer.from(JSON.stringify(v)).toString("base64url")).join(".");

const errors = [];
async function run(name, { anonymousDisabled = false, takenName = false }, check) {
  const page = await browser.newPage({ viewport: { width: 800, height: 360 } });
  await page.context().grantPermissions(["camera"], { origin: "http://localhost:4173" });
  const calls = [];
  errors.length = 0;
  page.on("console", message => { if (message.type() === "error" && message.text().includes("[realstrike]")) errors.push(message.text()); });
  page.on("pageerror", error => errors.push(String(error)));
  await page.route("**/*.supabase.co/**", async route => {
    const url = new URL(route.request().url());
    calls.push(url.pathname);
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "x-supabase-api-version": "2024-01-01" }, body: JSON.stringify(body) });
    if (url.pathname === "/auth/v1/signup") {
      if (anonymousDisabled) return reply(422, { code: 422, error_code: "anonymous_provider_disabled", msg: "Anonymous sign-ins are disabled" });
      return reply(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: 4102444800, refresh_token: "test", user });
    }
    if (url.pathname === "/rest/v1/rpc/register_player") {
      if (takenName) return reply(409, { code: "23505", message: "duplicate key value" });
      return reply(200, { user_id: userId, username: route.request().postDataJSON().p_username, total_kills: 0 });
    }
    if (url.pathname === "/rest/v1/game_rooms" && route.request().method() === "POST") return reply(201, { ...route.request().postDataJSON(), id: userId, status: "waiting" });
    if (url.pathname === "/rest/v1/game_rooms" && route.request().method() === "PATCH") return reply(200, { id: userId });
    // Delay the profile lookup so it lands after registration (the old bounce-back bug).
    if (url.searchParams.has("user_id")) await new Promise(r => setTimeout(r, 1000));
    return reply(200, []);
  });
  await page.goto("http://localhost:4173/");
  await page.getByPlaceholder("e.g. ShadowRift").fill("Shadow Rift");
  await page.getByRole("button", { name: "ENTER THE FIELD" }).click();
  await check(page, calls);
  console.log("PASS", name);
  await page.close();
}

const visible = async (page, text) => {
  const status = page.getByRole("status").filter({ hasText: text });
  await status.waitFor();
  await status.scrollIntoViewIfNeeded();
  const box = await status.boundingBox();
  assert.ok(box && box.y >= 0 && box.y < 360, "status message is on screen");
};

try {
  await run("new player gets in and stays in", {}, async (page, calls) => {
    await visible(page, "YOU'RE IN");
    await page.waitForTimeout(1500);
    assert.ok(await page.getByRole("button", { name: /DEPLOY SQUAD/ }).isVisible());
    assert.ok(await page.getByRole("button", { name: /FIND A MATCH/ }).isVisible());
    assert.ok(await page.getByText("SURVIVAL OPS").isVisible());
    assert.ok(await page.getByText("BATTLE ROYALE").isVisible());
    assert.equal(await page.getByRole("button", { name: /SOLO/ }).count(), 0, "lobby does not offer an offline or solo mode");
    assert.ok(calls.includes("/auth/v1/signup") && calls.includes("/rest/v1/rpc/register_player"));
  });
  await run("both online modes create squad rooms", {}, async page => {
    await page.getByRole("button", { name: /DEPLOY SQUAD/ }).click();
    await page.getByText("SQUAD CODE").waitFor();
    assert.match(await page.locator(".rs-code").textContent(), /^[A-Z2-9]{6}$/);
    assert.ok(await page.getByRole("button", { name: "WAITING FOR PLAYERS" }).isVisible());
    await page.getByRole("button", { name: "LEAVE" }).click();
    await page.getByRole("button", { name: /FIND A MATCH/ }).waitFor();

    await page.getByRole("button", { name: /FIND A MATCH/ }).click();
    await page.getByText("BATTLE ROYALE ROOM").waitFor();
    assert.match(await page.locator(".rs-code").textContent(), /^[A-Z2-9]{6}$/);
    assert.ok(await page.getByRole("button", { name: "WAITING FOR PLAYERS" }).isVisible());
    assert.deepEqual(errors, []);
    await page.screenshot({ path: "shots/two-mode-lobby.png" });
    await page.getByRole("button", { name: "LEAVE" }).click();
  });
  await run("disabled guest sign-in is explained", { anonymousDisabled: true }, page => visible(page, "anonymous_provider_disabled"));
  await run("taken username is explained", { takenName: true }, page => visible(page, "THAT NAME IS TAKEN"));
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
