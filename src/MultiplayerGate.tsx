import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Session, RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
const Game = lazy(() => import("./App").then(({ Game }) => ({ default: Game })));
const Armory = lazy(() => import("./Armory"));
import { ALL_WEAPONS, WEAPONS, type Weapon } from "./weapons";
const Showroom = lazy(() => import("./Showroom"));
import "./lobby.css";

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

export default function MultiplayerGate() {
  const [session, setSession] = useState<Session | null>(null);
  const [username, setUsername] = useState("");
  const [usernameInput, setUsernameInput] = useState("");
  const [room, setRoom] = useState<Room | null>(null);
  const [squadSize, setSquadSize] = useState(2);
  const [mode, setMode] = useState<"survival" | "duel">("survival");
  const [preview, setPreview] = useState<Weapon>("machinegun");
  const [gunsmith, setGunsmith] = useState(false);
  const [showRanks, setShowRanks] = useState(false);
  const [online, setOnline] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("CHOOSE YOUR CALLSIGN TO ENTER");
  const [launched, setLaunched] = useState(false);
  const [loadout, setLoadout] = useState<Weapon[] | null>(null);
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
    const current = supabase.channel("room:" + room.id, { config: { private: true, presence: { key: session.user.id }, broadcast: { self: true } } });
    channel.current = current;
    current.on("presence", { event: "sync" }, () => {
      const users = new Set<string>();
      Object.values(current.presenceState()).flat().forEach((entry: any) => {
        if (typeof entry?.user_id === "string") users.add(entry.user_id);
      });
      setOnline(users.size);
    });
    current.on("broadcast", { event: "match_start" }, message => {
      const payload = message.payload as { hostId?: string };
      if (!payload.hostId || payload.hostId !== room.host_user_id) return;
      void supabase.from("game_rooms").select("status,host_user_id").eq("id", room.id).maybeSingle()
        .then(({ data, error }) => {
          if (error || !data || data.status !== "active" || data.host_user_id !== payload.hostId) {
            setNotice("MATCH START REJECTED — HOST STATE COULD NOT BE VERIFIED");
            return;
          }
          setLaunched(true);
        });
    });
    current.on("broadcast", { event: "room_closed" }, message => {
      const payload = message.payload as { hostId?: string };
      if (!payload.hostId || payload.hostId !== room.host_user_id) return;
      void supabase.from("game_rooms").select("status,host_user_id").eq("id", room.id).maybeSingle()
        .then(async ({ data, error }) => {
          if (!error && data?.status === "cancelled" && data.host_user_id === payload.hostId) {
            const { error: cleanupError } = await supabase.from("room_players")
              .delete().eq("room_id", room.id).eq("user_id", session.user.id);
            setNotice(cleanupError ? "HOST CLOSED THE ROOM — MEMBERSHIP CLEANUP FAILED: " + cleanupError.message : "HOST CLOSED THE ROOM");
            setRoom(null);
            setLaunched(false);
            setLoadout(null);
          }
        });
    });
    current.subscribe(async (status, err) => {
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

  async function createRoom(roomMode: "survival" | "duel", size: number) {
    if (!session?.user || !username) return;
    setBusy(true);
    try {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      const roomCode = Array.from(bytes, n => alphabet[n % alphabet.length]).join("");
      const { data, error } = await supabase.from("game_rooms").insert({
        room_code: roomCode, mode: roomMode, host_user_id: session.user.id, max_players: size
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
      if (size === 1) {
        const { data: startedRoom, error: startError } = await supabase.from("game_rooms")
          .update({ status: "active" }).eq("id", data.id).in("status", ["waiting", "starting"]).select("id").maybeSingle();
        if (startError || !startedRoom) {
          await supabase.from("room_players").delete().eq("room_id", data.id).eq("user_id", session.user.id);
          const cleanup = await supabase.from("game_rooms").delete().eq("id", data.id);
          setNotice("SOLO MATCH START FAILED: " + (startError?.message ?? "ROOM COULD NOT BE ACTIVATED") + (cleanup.error ? " · CLEANUP: " + cleanup.error.message : ""));
          return;
        }
      }
      setRoom({ ...data, status: size === 1 ? "active" : data.status } as Room);
      if (size === 1) setLaunched(true);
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

  async function deployRoom() {
    if (!room || !session?.user || !canDeploy || room.host_user_id !== session.user.id) return;
    setBusy(true);
    try {
      const { data: startedRoom, error } = await supabase.from("game_rooms").update({ status: "active" })
        .eq("id", room.id).in("status", ["waiting", "starting"])
        .select("id").maybeSingle();
      if (error || !startedRoom) {
        setNotice("MATCH START FAILED: " + (error?.message ?? "ROOM IS NO LONGER STARTABLE"));
        return;
      }
      const sent = await channel.current?.send({
        type: "broadcast",
        event: "match_start",
        payload: { hostId: session.user.id }
      });
      if (sent !== "ok") {
        setNotice("MATCH START SIGNAL FAILED — CHECK CONNECTION");
        return;
      }
      setLaunched(true);
    } catch (error) {
      setNotice("MATCH START FAILED: " + String(error));
    } finally {
      setBusy(false);
    }
  }

  async function leaveRoom() {
    if (!room || !session?.user) return;
    setBusy(true);
    let leaveNotice = "YOU LEFT THE ROOM";
    if (room.host_user_id === session.user.id) {
      const { data: closedRoom, error: closeError } = await supabase.from("game_rooms")
        .update({ status: "cancelled" }).eq("id", room.id)
        .in("status", ["waiting", "starting", "active"]).select("id").maybeSingle();
      if (closeError) {
        setNotice("ROOM CLOSE FAILED: " + closeError.message);
        setBusy(false);
        return;
      }
      if (closedRoom) {
        const sent = await channel.current?.send({
          type: "broadcast", event: "room_closed", payload: { hostId: session.user.id }
        });
        if (sent !== "ok") leaveNotice = "ROOM CLOSED, BUT THE LOBBY CLOSE SIGNAL FAILED";
      }
    }
    const { error: leaveError } = await supabase.from("room_players")
      .delete().eq("room_id", room.id).eq("user_id", session.user.id);
    if (leaveError) {
      setNotice("ROOM EXIT FAILED — YOUR MEMBERSHIP IS STILL ACTIVE: " + leaveError.message);
      setBusy(false);
      return;
    }
    setRoom(null); setLaunched(false); setLoadout(null); setBusy(false); setNotice(leaveNotice);
  }

  async function recordKill() {
    if (!room) return;
    const { error } = await supabase.rpc("record_player_kill", { p_room_id: room.id });
    if (error) setNotice("KILL STAT COULD NOT SYNC: " + error.message);
    else void refreshLeaderboard();
  }

  const roomOverCapacity = !!room && online > room.max_players;
  const canDeploy = !!room && online === room.max_players && (room.mode !== "duel" || online >= 2);
  const status = <p role="status" aria-live="polite" className={notice.includes("FAILED") || notice.includes("NOT AVAILABLE") || notice.includes("MUST BE") ? "rs-status bad" : "rs-status"}>{notice}</p>;

  // Battle Royale needs at least two players; Survival can be played alone.
  const matchSize = mode === "duel" ? Math.max(2, squadSize) : squadSize;

  if (gunsmith && !room) return <Suspense fallback={<main className="rs-screen"><p>LOADING GUNSMITH…</p></main>}>
    <Armory deployLabel="SAVE" onDeploy={() => setGunsmith(false)} onBack={() => setGunsmith(false)} />
  </Suspense>;

  if (launched && room && !loadout) return <Suspense fallback={<main className="rs-screen" role="status"><div className="rs-logo">REAL<b>STRIKE</b></div><p>LOADING ARMORY…</p></main>}>
    <Armory onDeploy={setLoadout} onBack={() => void leaveRoom()} />
  </Suspense>;

  if (launched && room && loadout) return <>
    <Suspense fallback={<main className="rs-screen" role="status"><div className="rs-logo">REAL<b>STRIKE</b></div><p>LOADING 3D GAME ENGINE…</p></main>}>
      <Game autoCamera loadout={loadout} playerCount={room.max_players} channel={gameChannel} playerId={session?.user.id ?? ""} initialMode={room.mode === "duel" ? "battle" : "survival"} modeLocked onKill={() => void recordKill()} onExit={() => void leaveRoom()} />
    </Suspense>
    {room.max_players > 1 && <div className="rs-room-badge">ROOM {room.room_code} · {online} CONNECTED</div>}
  </>;

  if (room) return <main className="rs-screen">
    <header className="rs-top"><div className="rs-logo">REAL<b>STRIKE</b></div>{status}</header>
    <div className="rs-squad">
      <small>{room.mode === "duel" ? "BATTLE ROYALE ROOM" : "SQUAD CODE"}</small>
      <div className="rs-code">{room.room_code}</div>
      <p>{online} / {room.max_players} CONNECTED</p>
      <div className="rs-row">
        <button className="rs-btn ghost" disabled={busy} onClick={() => void leaveRoom()}>LEAVE</button>
        <button className="rs-btn" disabled={busy || !canDeploy || room.host_user_id !== session?.user.id} onClick={() => void deployRoom()}>{roomOverCapacity ? "ROOM FULL — LEAVE" : room.host_user_id !== session?.user.id ? "WAITING FOR HOST" : canDeploy ? "DEPLOY" : "WAITING FOR PLAYERS"}</button>
      </div>
    </div>
  </main>;

  return <main className="rs-screen">
    <header className="rs-top">
      <div className="rs-logo">REAL<b>STRIKE</b></div>
      {status}
      {username && <button className="rs-callsign" onClick={() => { setUsername(""); setUsernameInput(""); }}><small>CALLSIGN · EDIT</small>{username}</button>}
    </header>
    {!username ? <form className="rs-enter" onSubmit={enterWithUsername}>
      <h1>ENTER THE ARENA</h1>
      <input value={usernameInput} onChange={e => setUsernameInput(e.target.value)} placeholder="e.g. ShadowRift" aria-label="Player username" maxLength={16} autoCapitalize="none" autoCorrect="off" />
      <button type="submit" className="rs-btn" disabled={busy}>{busy ? "CONNECTING..." : "ENTER THE FIELD"}</button>
    </form> : <div className="rs-lobby">
      <nav className="rs-menu" aria-label="Lobby menu">
        <button className="rs-menu-item" onClick={() => setGunsmith(true)}>GUNSMITH</button>
        <button className="rs-menu-item" aria-pressed={showRanks} onClick={() => { setShowRanks(value => !value); void refreshLeaderboard(); }}>LEADERBOARD</button>
        {showRanks ? <section className="rs-ranks">
          <ol>{leaderboard.map((player, index) => <li key={player.username}><b>{index + 1}</b><span>{player.username}</span><strong>{Number(player.total_kills).toLocaleString()}</strong></li>)}</ol>
          {!leaderboard.length && <em>NO RANKED PLAYERS YET</em>}
        </section> : <form className="rs-join" onSubmit={joinRoom}>
          <small>JOIN A SQUAD</small>
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase().slice(0, 6))} placeholder="ROOM CODE" aria-label="Room code" maxLength={6} />
          <button className="rs-btn ghost" disabled={busy || code.length !== 6}>JOIN</button>
        </form>}
        <small className="rs-credit">3D MODELS BY VINISH.DEV · CC BY 4.0</small>
      </nav>
      <section className="rs-stage">
        <Suspense fallback={<div className="rs-showroom"><p>LOADING WEAPON…</p></div>}><Showroom weapon={preview} /></Suspense>
        <div className="rs-weapon-tabs">{ALL_WEAPONS.map(w => <button key={w} aria-pressed={preview === w} onClick={() => setPreview(w)}>{WEAPONS[w].label}</button>)}</div>
      </section>
      <aside className="rs-play">
        <button className="rs-mode" aria-pressed={mode === "survival"} onClick={() => setMode("survival")}><strong>SURVIVAL OPS</strong><small>ZOMBIE AND DRONE WAVES</small></button>
        <button className="rs-mode" aria-pressed={mode === "duel"} onClick={() => setMode("duel")}><strong>BATTLE ROYALE</strong><small>FIGHT NEARBY PLAYERS</small></button>
        <div className="rs-sizes">{(mode === "duel" ? [2, 3, 4] : [1, 2, 3, 4]).map(n => <button key={n} className="rs-chip" aria-pressed={matchSize === n} onClick={() => setSquadSize(n)}>{n === 1 ? "SOLO" : n + "P"}</button>)}</div>
        <button className="rs-start" disabled={busy} onClick={() => void createRoom(mode, matchSize)}>{busy ? "CONNECTING..." : "START"}</button>
      </aside>
    </div>}
  </main>;
}
