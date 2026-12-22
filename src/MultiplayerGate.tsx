import { useCallback, useEffect, useRef, useState, type FormEvent, type CSSProperties } from "react";
import type { Session, RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { Game } from "./App";

type Room = { id: string; room_code: string; mode: "survival" | "battle_royale" | "duel"; status: string; host_user_id: string; max_players: number };
type Leader = { username: string; total_kills: number };
type AuthFailure = { message?: string; code?: string; status?: number; details?: string; hint?: string };

/** Logs to the WebView console (visible in adb logcat) and returns text for the screen. */
function reportFailure(step: string, failure: unknown): string {
  const e = (failure ?? {}) as AuthFailure;
  console.error(`[realstrike:entry] ${step} failed`, JSON.stringify({ message: e.message ?? String(failure), code: e.code, status: e.status, details: e.details, hint: e.hint, online: navigator.onLine }));
  if (e.code === "anonymous_provider_disabled") return "ENTRY FAILED: GUEST SIGN-IN IS TURNED OFF ON THE SERVER [anonymous_provider_disabled]";
  if (e.code === "23505") return "USERNAME NOT AVAILABLE: THAT NAME IS TAKEN. TRY ANOTHER.";
  return `${step.toUpperCase()} FAILED${e.code ? " [" + e.code + "]" : ""}: ${e.message ?? String(failure)}`;
}

const shell: CSSProperties = { minHeight: "100dvh", background: "#080d12", color: "#eef4f6", display: "grid", placeItems: "center", padding: 18, fontFamily: "Arial, sans-serif" };
const panel: CSSProperties = { width: "min(100%, 480px)", background: "linear-gradient(145deg,#17232c,#0c131a)", border: "1px solid #30414d", borderRadius: 18, padding: 22, boxSizing: "border-box", boxShadow: "0 18px 60px #0009" };
const field: CSSProperties = { width: "100%", boxSizing: "border-box", padding: "14px 13px", borderRadius: 9, border: "1px solid #41525e", background: "#080e14", color: "white", fontSize: 16, marginTop: 8 };
const action: CSSProperties = { width: "100%", padding: 14, border: 0, borderRadius: 9, background: "#d52e39", color: "white", fontWeight: 800, letterSpacing: 1, marginTop: 12, cursor: "pointer" };

export default function MultiplayerGate() {
  const [session, setSession] = useState<Session | null>(null);
  const [username, setUsername] = useState("");
  const [usernameInput, setUsernameInput] = useState("");
  const [mode, setMode] = useState<"survival" | "battle_royale" | "duel">("survival");
  const [room, setRoom] = useState<Room | null>(null);
  const [pvePlayers, setPvePlayers] = useState(1);
  const [online, setOnline] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("CHOOSE YOUR CALLSIGN TO ENTER");
  const [launched, setLaunched] = useState(false);
  const [leaderboard, setLeaderboard] = useState<Leader[]>([]);
  const [code, setCode] = useState("");
  const channel = useRef<RealtimeChannel | null>(null);
  const registering = useRef(false);
  const [gameChannel, setGameChannel] = useState<RealtimeChannel | null>(null);

  const refreshLeaderboard = useCallback(async () => {
    const { data, error } = await supabase.from("player_profiles")
      .select("username,total_kills").order("total_kills", { ascending: false }).order("username", { ascending: true }).limit(10);
    if (!error && data) setLeaderboard(data as Leader[]);
  }, []);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) setNotice("SESSION CHECK FAILED: " + error.message);
      setSession(data.session);
    }).catch(error => setNotice("SESSION CHECK FAILED: " + String(error)));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    void refreshLeaderboard();
    return () => {
      data.subscription.unsubscribe();
      if (channel.current) void supabase.removeChannel(channel.current);
    };
  }, [refreshLeaderboard]);

  useEffect(() => {
    if (!session?.user) return;
    let active = true;
    void supabase.from("player_profiles").select("username").eq("user_id", session.user.id).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        // Sign-in during ENTER THE FIELD starts this lookup before the profile exists.
        // Its empty result must not overwrite the name that registration is saving.
        if (registering.current) return;
        if (error) { setNotice(reportFailure("profile load", error)); return; }
        if (data?.username) {
          setUsername(data.username);
          setUsernameInput(data.username);
        } else {
          setNotice(shown => shown.startsWith("WELCOME") ? shown : "CHOOSE A USERNAME TO CONTINUE");
        }
      });
    return () => { active = false; };
  }, [session?.user.id]);

  useEffect(() => {
    if (!room || !session?.user) return;
    const current = supabase.channel("room:" + room.id, { config: { presence: { key: session.user.id } } });
    channel.current = current;
    current.on("presence", { event: "sync" }, () => {
      const users = new Set<string>();
      Object.values(current.presenceState()).flat().forEach((entry: any) => {
        if (typeof entry?.user_id === "string") users.add(entry.user_id);
      });
      setOnline(users.size);
    }).subscribe(async (status, err) => {
      if (status === "SUBSCRIBED") {
        const trackStatus = await current.track({ user_id: session.user.id, username, joined_at: new Date().toISOString() });
        if (trackStatus !== "ok") setNotice("LOBBY PRESENCE FAILED: " + trackStatus);
        setGameChannel(current);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setNotice("LOBBY CONNECTION " + status + (err?.message ? ": " + err.message : ""));
      }
    });
    return () => {
      setGameChannel(null);
      void supabase.removeChannel(current);
      if (channel.current === current) channel.current = null;
    };
  }, [room?.id, session?.user.id, username]);

  async function enterWithUsername(event: FormEvent) {
    event.preventDefault();
    const clean = usernameInput.trim().replace(/\s+/g, "_");
    if (!/^[A-Za-z0-9_]{3,16}$/.test(clean)) {
      setNotice("USERNAME MUST BE 3–16 CHARACTERS: LETTERS, NUMBERS OR _");
      return;
    }
    setBusy(true);
    registering.current = true;
    setNotice("CONNECTING TO REALSTRIKE...");
    let step = "session check";
    try {
      const current = await supabase.auth.getSession();
      if (current.error) reportFailure(step, current.error);
      let activeSession = current.data.session;
      if (!activeSession) {
        step = "guest sign-in";
        const { data, error } = await supabase.auth.signInAnonymously({ options: { data: { username: clean } } });
        if (error) { setNotice(reportFailure(step, error)); return; }
        activeSession = data.session;
      }
      if (!activeSession) { setNotice(reportFailure(step, { message: "No session was created. Please try again." })); return; }
      setSession(activeSession);
      step = "player registration";
      const { data, error } = await supabase.rpc("register_player", { p_username: clean });
      if (error) { setNotice(reportFailure(step, error)); return; }
      const registered = Array.isArray(data) ? data[0] : data;
      setUsername(registered?.username ?? clean);
      setUsernameInput(registered?.username ?? clean);
      setNotice("WELCOME, " + clean.toUpperCase() + " — YOU'RE IN");
      console.info("[realstrike:entry] registered");
      void refreshLeaderboard();
    } catch (error) {
      setNotice(reportFailure(step, error));
    } finally { registering.current = false; setBusy(false); }
  }

  async function createRoom() {
    if (!session?.user || !username) return;
    setBusy(true);
    try {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      const roomCode = Array.from(bytes, n => alphabet[n % alphabet.length]).join("");
      const { data, error } = await supabase.from("game_rooms").insert({
        room_code: roomCode, mode, host_user_id: session.user.id, max_players: mode === "duel" ? 2 : mode === "survival" ? pvePlayers : 8
      }).select("id,room_code,mode,status,host_user_id,max_players").single();
      if (error || !data) {
        setNotice("ROOM CREATION FAILED" + (error?.code ? " [" + error.code + "]" : "") + ": " + (error?.message ?? "No room was returned."));
        return;
      }
      const { error: joinError } = await supabase.from("room_players").insert({ room_id: data.id, user_id: session.user.id });
      if (joinError) {
        const cleanup = await supabase.from("game_rooms").delete().eq("id", data.id);
        setNotice("ROOM MEMBERSHIP FAILED" + (joinError.code ? " [" + joinError.code + "]" : "") + ": " + joinError.message + (cleanup.error ? " · CLEANUP: " + cleanup.error.message : ""));
        return;
      }
      setRoom(data as Room);
      setNotice("ROOM CREATED — SHARE THE CODE WITH YOUR NEARBY PLAYERS");
    } catch (error) {
      setNotice("ROOM CREATION FAILED: " + String(error));
    } finally { setBusy(false); }
  }

  async function joinRoom(event: FormEvent) {
    event.preventDefault();
    if (!session?.user || !username) return;
    setBusy(true);
    try {
      const normalizedCode = code.replace(/[^A-Z0-9]/g, "").toUpperCase();
      const { data, error } = await supabase.from("game_rooms").select("id,room_code,mode,status,host_user_id,max_players")
        .eq("room_code", normalizedCode).eq("status", "waiting").maybeSingle();
      if (error) { setNotice("ROOM LOOKUP FAILED" + (error.code ? " [" + error.code + "]" : "") + ": " + error.message); return; }
      if (!data) { setNotice("ROOM NOT FOUND. CHECK THE 6-CHARACTER CODE."); return; }
      const { data: existing, error: membershipError } = await supabase.from("room_players")
        .select("room_id").eq("room_id", data.id).eq("user_id", session.user.id).maybeSingle();
      if (membershipError) { setNotice("ROOM MEMBERSHIP CHECK FAILED: " + membershipError.message); return; }
      if (!existing) {
        const { error: joinError } = await supabase.from("room_players").insert({ room_id: data.id, user_id: session.user.id });
        if (joinError) { setNotice("COULD NOT JOIN ROOM: " + joinError.message); return; }
      }
      setRoom(data as Room);
      setNotice(existing ? "YOU ARE ALREADY IN THIS ROOM" : "JOINED ROOM — WAITING FOR THE HOST");
    } catch (error) { setNotice("ROOM JOIN FAILED: " + String(error)); }
    finally { setBusy(false); }
  }

  async function leaveRoom() {
    if (!room || !session?.user) return;
    setBusy(true);
    await supabase.from("room_players").delete().eq("room_id", room.id).eq("user_id", session.user.id);
    if (room.host_user_id === session.user.id) await supabase.from("game_rooms").update({ status: "cancelled" }).eq("id", room.id);
    setRoom(null); setLaunched(false); setBusy(false); setNotice("YOU LEFT THE ROOM");
  }

  async function recordKill() {
    const { error } = await supabase.rpc("record_player_kill");
    if (error) setNotice("KILL STAT COULD NOT SYNC: " + error.message);
    else void refreshLeaderboard();
  }

  if (launched && room) return <><Game playerCount={room.max_players} channel={gameChannel} playerId={session?.user.id ?? ""} onKill={() => void recordKill()} /><div style={{ position: "fixed", top: 8, right: 8, zIndex: 10000, padding: "7px 10px", borderRadius: 8, background: "#101c24ed", border: "1px solid #536572", color: "#c9f3e4", fontSize: 11 }}>ROOM {room.room_code} · {online} CONNECTED</div></>;
  if (room) return <main style={shell}><section style={panel}>
    <div style={{ color: "#e34a52", fontWeight: 900, letterSpacing: 3 }}>REALSTRIKE AR</div>
    <h1 style={{ marginBottom: 5 }}>ONLINE LOBBY</h1>
    <p style={{ color: "#a8bac5" }}>{room.mode === "duel" ? "1V1 DUEL" : room.mode === "survival" ? `ZOMBIE + DRONE CO-OP · ${room.max_players} PLAYER${room.max_players === 1 ? "" : "S"}` : "BATTLE ROYALE"} · {username}</p>
    <div style={{ fontSize: 34, letterSpacing: 8, fontWeight: 900, textAlign: "center", padding: 18, background: "#070c11", borderRadius: 12 }}>{room.room_code}</div>
    <p style={{ textAlign: "center", color: "#c5d4db" }}>{online} PLAYER{online === 1 ? "" : "S"} CONNECTED</p>
    <p style={{ color: "#91a4af", fontSize: 12, lineHeight: 1.6 }}>{room.mode === "survival" ? `Clear escalating zombie and drone waves together. This room is set for ${room.max_players} player${room.max_players === 1 ? "" : "s"}.` : "The arena stays locked until its actual online combat systems are ready."}</p>
    <button style={action} disabled={busy || room.mode === "duel" || online !== room.max_players && room.mode === "survival" || room.mode === "battle_royale"} onClick={() => setLaunched(true)}>{room.mode === "duel" ? (online === 2 ? "PVP COMBAT IN DEVELOPMENT" : "WAITING FOR OPPONENT") : room.mode === "battle_royale" ? "BATTLE ROYALE IN DEVELOPMENT" : online === room.max_players ? "DEPLOY TO PVE" : `WAITING FOR ${room.max_players - online} PLAYER${room.max_players - online === 1 ? "" : "S"}`}</button>
    <button style={{ ...action, background: "#293842" }} disabled={busy} onClick={() => void leaveRoom()}>LEAVE ROOM</button>
  </section></main>;

  return <main style={shell}><section style={panel}>
    <div style={{ color: "#e34a52", fontWeight: 900, letterSpacing: 3 }}>REALSTRIKE AR</div>
    <h1 style={{ fontSize: 30, margin: "8px 0" }}>FIELD OPERATIONS</h1>
    <p role="status" aria-live="polite" style={{ color: notice.includes("FAILED") || notice.includes("NOT AVAILABLE") || notice.includes("MUST BE") ? "#ff9a9a" : "#b9d8cf", background: "#101c22", border: "1px solid #354b54", borderRadius: 8, padding: "10px 12px", fontSize: 12, minHeight: 38, lineHeight: 1.5 }}>{notice}</p>
    {!username ? <>
      <p style={{ color: "#9eafb9", lineHeight: 1.5, fontSize: 13 }}>Choose a callsign. No email, password or verification code.</p>
      <form onSubmit={enterWithUsername}>
        <label style={{ fontSize: 12, color: "#bdcbd2" }}>PLAYER USERNAME</label>
        <input style={field} value={usernameInput} onChange={e => setUsernameInput(e.target.value)} placeholder="e.g. ShadowRift" maxLength={16} autoCapitalize="none" autoCorrect="off" />
        <small style={{ color: "#7f929c" }}>3–16 characters · letters, numbers and underscores</small>
        <button type="submit" style={{ ...action, minHeight: 50, touchAction: "manipulation" }} disabled={busy}>{busy ? "CONNECTING..." : "ENTER THE FIELD"}</button>
      </form>
    </> : <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "12px 0 16px" }}>
        <div><small style={{ color: "#8499a4" }}>PLAYER CALLSIGN</small><div style={{ fontSize: 20, fontWeight: 900 }}>{username}</div></div>
        <button style={{ ...action, width: "auto", margin: 0, padding: "9px 12px", background: "#293842" }} onClick={() => { setUsername(""); setUsernameInput(""); }}>CHANGE NAME</button>
      </div>
      <label style={{ fontSize: 12, color: "#bdcbd2" }}>MATCH MODE</label>
      <select style={field} value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
        <option value="survival">PVE — ZOMBIE + DRONE WAVES (1–4 PLAYERS)</option><option value="duel">1V1 DUEL — 2 PLAYERS</option>
        <option value="battle_royale">BATTLE ROYALE</option>
      </select>
      {mode === "survival" && <><label style={{ display: "block", fontSize: 12, color: "#bdcbd2", marginTop: 12 }}>PVE SQUAD SIZE</label><select style={field} value={pvePlayers} onChange={e => setPvePlayers(Number(e.target.value))}><option value={1}>SOLO — 1 PLAYER</option><option value={2}>DUO — 2 PLAYERS</option><option value={3}>TRIO — 3 PLAYERS</option><option value={4}>SQUAD — 4 PLAYERS</option></select></>}
      <button style={action} disabled={busy} onClick={() => void createRoom()}>{busy ? "CREATING..." : "CREATE ONLINE ROOM"}</button>
      <form onSubmit={joinRoom}>
        <label style={{ fontSize: 12, color: "#bdcbd2", display: "block", marginTop: 18 }}>JOIN WITH ROOM CODE</label>
        <input style={field} value={code} onChange={e => setCode(e.target.value.toUpperCase().slice(0,6))} placeholder="6-CHARACTER CODE" maxLength={6} />
        <button style={{ ...action, background: "#314654" }} disabled={busy || code.length !== 6}>JOIN ROOM</button>
      </form>
    </>}
    <section style={{ marginTop: 22, padding: 15, background: "#080e14", border: "1px solid #35454f", borderRadius: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <b style={{ letterSpacing: 1.5, fontSize: 13 }}>GLOBAL LEADERBOARD</b>
        <button onClick={() => void refreshLeaderboard()} style={{ background: "transparent", border: "1px solid #52636d", color: "#b8c9d0", borderRadius: 6, padding: "6px 9px", fontSize: 10 }}>REFRESH</button>
      </div>
      {leaderboard.length ? leaderboard.map((player, index) => <div key={player.username} style={{ display: "grid", gridTemplateColumns: "34px 1fr auto", gap: 8, padding: "9px 3px", borderTop: "1px solid #263640", alignItems: "center" }}>
        <b style={{ color: index < 3 ? "#e5bd62" : "#82949e" }}>#{index + 1}</b><span style={{ fontWeight: 800 }}>{player.username}</span><strong style={{ color: "#e5bd62" }}>{Number(player.total_kills).toLocaleString()} KILLS</strong>
      </div>) : <p style={{ color: "#8497a0", fontSize: 12 }}>No players ranked yet. Be the first on the board.</p>}
    </section>
    <p style={{ color: "#738793", fontSize: 10, lineHeight: 1.5 }}>Player profiles, leaderboard and room membership are synced through Supabase. PvE supports solo through four-player rooms; shared enemy combat and live PvP still require implementation.</p>
  </section></main>;
}
