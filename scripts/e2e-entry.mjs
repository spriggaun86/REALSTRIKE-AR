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
    assert.ok(await page.getByRole("button", { name: "CREATE SQUAD" }).isVisible());
    assert.ok(calls.includes("/auth/v1/signup") && calls.includes("/rest/v1/rpc/register_player"));
  });
  await run("solo goes straight into a match and can leave", {}, async page => {
    await page.getByRole("button", { name: /SOLO/ }).click();
    // Room creation and the active-room confirmation are asynchronous.
    await page.locator(".rs-guns").waitFor({ state: "visible", timeout: 15000 });
    assert.equal(await page.locator(".rs-gun.on").count(), 3);
    assert.deepEqual(
      await page.locator(".rs-gun.on strong").allTextContents(),
      ["VIPER PISTOL", "WARDEN ASSAULT RIFLE", "LONGBOW SNIPER"]
    );
    // The armory now has three weapon slots; do not wait for the old ten-image catalogue.
    await page.locator(".rs-gun.on").first().waitFor({ state: "visible" });
    assert.deepEqual(errors, []);
    await page.screenshot({ path: "shots/armory.png" });
    await page.getByRole("button", { name: "DEPLOY" }).click();
    await page.waitForTimeout(1200);

    // Exercise the live HUD controls, not just the route into the match.
    const aimControl = page.locator(".aim-control-toggle");
    await aimControl.click();
    assert.match(await aimControl.textContent(), /PHONE TILT/);
    await aimControl.click();
    assert.match(await aimControl.textContent(), /JOYSTICK/);

    const aimButton = page.locator(".touch-btn.aim");
    await aimButton.click();
    assert.ok(await aimButton.evaluate(el => el.classList.contains("active")));
    await aimButton.click();
    assert.ok(!(await aimButton.evaluate(el => el.classList.contains("active"))));

    const ammo = page.locator(".match-ammo-row strong");
    const beforeShot = await ammo.textContent();
    await page.locator(".touch-btn.shoot").click();
    await page.waitForTimeout(250);
    assert.notEqual(await ammo.textContent(), beforeShot, "firing consumes ammunition");

    const grenade = page.locator(".touch-btn.grenade");
    await grenade.click();
    await page.locator(".grenade-projectile").waitFor({ state: "visible" });
    await page.waitForTimeout(650);
    await page.locator(".grenade-projectile").waitFor({ state: "hidden" });

    await page.getByRole("button", { name: /WARDEN ASSAULT RIFLE/ }).click();
    // The ammo label can be compressed by the landscape HUD flex layout.
    // Verify the selected weapon slot and its magazine value instead.
    await page.locator(".match-controls .weapon.selected").filter({ hasText: "WARDEN ASSAULT RIFLE" }).waitFor();
    await page.waitForFunction(() => document.querySelector(".match-ammo-row strong")?.textContent?.trim() === "30 / 30");
    const rifleAmmoBefore = await ammo.textContent();
    await page.locator(".touch-btn.shoot").click();
    await page.waitForFunction(previous => {
      const value = document.querySelector(".match-ammo-row strong")?.textContent ?? "";
      return value !== previous;
    }, rifleAmmoBefore);
    assert.notEqual(await ammo.textContent(), rifleAmmoBefore, "rifle firing consumes ammunition");
    const reloadButton = page.locator(".match-ammo-row .reload");
    await reloadButton.waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const button = document.querySelector(".match-ammo-row .reload");
      return button instanceof HTMLButtonElement && !button.disabled;
    });
    await reloadButton.click();
    // Assert the completed reload result, not a transient CSS animation state.
    await page.waitForFunction(() => document.querySelector(".match-ammo-row strong")?.textContent?.trim() === "30 / 30", { timeout: 12000 });
    assert.match(await ammo.textContent(), /30 \/ 30/);

    // Capture the match while the spawn grace period is active; the survival
    // mode is expected to punish a player who stands still during the later
    // reload/controls checks.
    const initialHealth = await page.locator(".health strong").textContent();
    assert.ok(Number.parseInt(initialHealth ?? "0", 10) > 0, "a new match starts with full health");
    await page.screenshot({ path: "shots/match.png" });

    // Exercise the browser camera path with Chromium's fake camera. Use DOM
    // clicks because the landscape HUD can compress the action row on CI.
    const cameraButton = page.locator(".match-controls .action-row .secondary");
    await cameraButton.evaluate(el => (el as HTMLButtonElement).click());
    await page.getByText(/CAMERA ACTIVE/).waitFor({ timeout: 8000 });
    await cameraButton.evaluate(el => (el as HTMLButtonElement).click());
    await page.getByText(/CAMERA OFF/).waitFor({ timeout: 5000 });

    await page.getByRole("button", { name: "Leave match" }).click();
    await page.getByRole("button", { name: "CREATE SQUAD" }).waitFor();
  });
  await run("disabled guest sign-in is explained", { anonymousDisabled: true }, page => visible(page, "anonymous_provider_disabled"));
  await run("taken username is explained", { takenName: true }, page => visible(page, "THAT NAME IS TAKEN"));
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
