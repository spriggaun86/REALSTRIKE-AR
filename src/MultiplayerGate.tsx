import { useEffect, useRef, useState, type FormEvent, type CSSProperties } from "react";
import type { Session, RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { Game } from "./App";

type Room = { id: string; room_code: string; mode: "survival" | "battle_royale"; status: string; host_user_id: string; max_players: number };
const shell: CSSProperties = { minHeight: "100dvh", background: "#080d12", color: "#eef4f6", display: "grid", placeItems: "center", padding: 20, fontFamily: "Arial, sans-serif" };
const panel: CSSProperties = { width: "min(100%, 440px)", background: "linear-gradient(145deg,#17232c,#0c131a)", border: "1px solid #30414d", borderRadius: 18, padding: 24, boxSizing: "border-box", boxShadow: "0 18px 60px #0009" };
const field: CSSProperties = { width: "100%", boxSizing: "border-box", padding: "14px 13px", borderRadius: 9, border: "1px solid #41525e", background: "#080e14", color: "white", fontSize: 16, marginTop: 8 };
const action: CSSProperties = { width: "100%", padding: 14, border: 0, borderRadius: 9, background: "#d52e39", color: "white", fontWeight: 800, letterSpacing: 1, marginTop: 12 };

export default function MultiplayerGate() {
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"survival" | "battle_royale">("survival");
  const [room, setRoom] = useState<Room | null>(null);
  const [online, setOnline] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("SIGN IN TO ENTER ONLINE MATCHMAKING");
  const [sent, setSent] = useState(false);
  const [launched, setLaunched] = useState(false);
  const channel = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) setNotice("SESSION CHECK FAILED: " + error.message);
      setSession(data.session);
    }).catch(error => setNotice("SESSION CHECK FAILED: " + String(error)));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => {
      data.subscription.unsubscribe();
      if (channel.current) void supabase.removeChannel(channel.current);
    };
  }, []);

  useEffect(() => {
    if (!room || !session?.user) return;
    const current = supabase.channel("room:" + room.id, {
      config: { presence: { key: session.user.id } }
    });
    channel.current = current;
    current
      .on("presence", { event: "sync" }, () => {
        const state = current.presenceState();
        const users = new Set<string>();
        Object.values(state).flat().forEach((entry: any) => {
          if (typeof entry?.user_id === "string") users.add(entry.user_id);
        });
        setOnline(users.size);
      })
      .subscribe(async (status, err) => {
        if (status === "SUBSCRIBED") {
          const trackStatus = await current.track({ user_id: session.user.id, joined_at: new Date().toISOString() });
          if (trackStatus !== "ok") setNotice("LOBBY PRESENCE FAILED: " + trackStatus);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setNotice("LOBBY CONNECTION " + status + (err?.message ? ": " + err.message : ""));
        }
      });
    return () => {
      void supabase.removeChannel(current);
      if (channel.current === current) channel.current = null;
    };
  }, [room?.id, session?.user.id]);

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
      if (error) setNotice("EMAIL SIGN-IN FAILED: " + error.message);
      else { setSent(true); setNotice("6-DIGIT SIGN-IN CODE SENT TO YOUR EMAIL"); }
    } catch (error) {
      setNotice("EMAIL SIGN-IN FAILED: " + String(error));
    } finally { setBusy(false); }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({ email: email.trim(), token: otp.trim(), type: "email" });
      if (error) setNotice("CODE NOT ACCEPTED: " + error.message);
      else { setSession(data.session); setNotice("AUTHENTICATED — ONLINE LOBBY READY"); }
    } catch (error) {
      setNotice("CODE VERIFICATION FAILED: " + String(error));
    } finally { setBusy(false); }
  }

  async function createRoom() {
    if (!session?.user) return;
    setBusy(true);
    try {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      const roomCode = Array.from(bytes, n => alphabet[n % alphabet.length]).join("");
      const { data, error } = await supabase.from("game_rooms").insert({
        room_code: roomCode, mode, host_user_id: session.user.id, max_players: 8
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
    if (!session?.user) return;
    setBusy(true);
    try {
      const normalizedCode = code.replace(/[^A-Z0-9]/g, "").toUpperCase();
      const { data, error } = await supabase.from("game_rooms").select("id,room_code,mode,status,host_user_id,max_players")
        .eq("room_code", normalizedCode).eq("status", "waiting").maybeSingle();
      if (error) {
        setNotice("ROOM LOOKUP FAILED" + (error.code ? " [" + error.code + "]" : "") + ": " + error.message);
        return;
      }
      if (!data) {
        setNotice("ROOM NOT FOUND. CHECK THE 6-CHARACTER CODE OR ASK THE HOST TO CREATE A NEW ROOM.");
        return;
      }
      const { data: existing, error: membershipError } = await supabase.from("room_players")
        .select("room_id").eq("room_id", data.id).eq("user_id", session.user.id).maybeSingle();
      if (membershipError) {
        setNotice("ROOM MEMBERSHIP CHECK FAILED" + (membershipError.code ? " [" + membershipError.code + "]" : "") + ": " + membershipError.message);
        return;
      }
      if (!existing) {
        const { error: joinError } = await supabase.from("room_players").insert({ room_id: data.id, user_id: session.user.id });
        if (joinError) {
          setNotice("COULD NOT JOIN ROOM" + (joinError.code ? " [" + joinError.code + "]" : "") + ": " + joinError.message);
          return;
        }
      }
      setRoom(data as Room);
      setNotice(existing ? "YOU ARE ALREADY IN THIS ROOM" : "JOINED ROOM — WAITING FOR THE HOST");
    } catch (error) {
      setNotice("ROOM JOIN FAILED: " + String(error));
    } finally { setBusy(false); }
  }

  async function leaveRoom() {
    if (!room || !session?.user) return;
    setBusy(true);
    await supabase.from("room_players").delete().eq("room_id", room.id).eq("user_id", session.user.id);
    if (room.host_user_id === session.user.id) {
      await supabase.from("game_rooms").update({ status: "cancelled" }).eq("id", room.id);
    }
    setRoom(null);
    setLaunched(false);
    setBusy(false);
    setNotice("YOU LEFT THE ROOM");
  }

  if (launched && room) return <><Game /><div style={{ position: "fixed", top: 8, right: 8, zIndex: 10000, padding: "7px 10px", borderRadius: 8, background: "#101c24ed", border: "1px solid #536572", color: "#c9f3e4", fontSize: 11 }}>ROOM {room.room_code} · {online} CONNECTED</div></>;
  if (room) return <main style={shell}><section style={panel}>
    <div style={{ color: "#e34a52", fontWeight: 900, letterSpacing: 3 }}>REALSTRIKE AR</div>
    <h1 style={{ marginBottom: 5 }}>ONLINE LOBBY</h1>
    <p style={{ color: "#a8bac5" }}>{room.mode === "survival" ? "SURVIVAL CO-OP" : "BATTLE ROYALE"}</p>
    <div style={{ fontSize: 34, letterSpacing: 8, fontWeight: 900, textAlign: "center", padding: 18, background: "#070c11", borderRadius: 12 }}>{room.room_code}</div>
    <p style={{ textAlign: "center", color: "#c5d4db" }}>{online} PLAYER{online === 1 ? "" : "S"} CONNECTED</p>
    <p style={{ color: "#91a4af", fontSize: 12, lineHeight: 1.6 }}>Lobby presence is live. Shared AR positioning and synchronized combat are still being integrated; entering the range below does not yet mean you are fighting other connected players.</p>
    <button style={action} disabled={busy} onClick={() => setLaunched(true)}>ENTER 3D RANGE</button>
    <button style={{ ...action, background: "#293842" }} disabled={busy} onClick={() => void leaveRoom()}>LEAVE ROOM</button>
  </section></main>;

  return <main style={shell}><section style={panel}>
    <div style={{ color: "#e34a52", fontWeight: 900, letterSpacing: 3 }}>REALSTRIKE AR</div>
    <h1 style={{ fontSize: 30, margin: "8px 0" }}>ONLINE COMBAT</h1>
    <p style={{ color: "#9eafb9", lineHeight: 1.5, fontSize: 13 }}>Sign in with an email code. No guest or anonymous accounts.</p>
    {!session ? !sent ? <form onSubmit={requestCode}>
      <label style={{ fontSize: 12, color: "#bdcbd2" }}>EMAIL ADDRESS</label>
      <input style={field} type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
      <button style={action} disabled={busy}>{busy ? "SENDING..." : "SEND SIGN-IN CODE"}</button>
    </form> : <form onSubmit={verifyCode}>
      <label style={{ fontSize: 12, color: "#bdcbd2" }}>6-DIGIT EMAIL CODE</label>
      <input style={field} inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={otp} onChange={e => setOtp(e.target.value)} placeholder="Enter code" required />
      <button style={action} disabled={busy}>{busy ? "VERIFYING..." : "VERIFY AND SIGN IN"}</button>
      <button type="button" style={{ ...action, background: "#293842" }} onClick={() => { setSent(false); setOtp(""); }}>CHANGE EMAIL</button>
    </form> : <>
      <p style={{ color: "#b6c7d0", fontSize: 13 }}>SIGNED IN: {session.user.email}</p>
      <label style={{ fontSize: 12, color: "#bdcbd2" }}>MATCH MODE</label>
      <select style={field} value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
        <option value="survival">SURVIVAL CO-OP</option>
        <option value="battle_royale">BATTLE ROYALE</option>
      </select>
      <button style={action} disabled={busy} onClick={() => void createRoom()}>{busy ? "CREATING..." : "CREATE ONLINE ROOM"}</button>
      <form onSubmit={joinRoom}>
        <label style={{ fontSize: 12, color: "#bdcbd2", display: "block", marginTop: 18 }}>JOIN WITH ROOM CODE</label>
        <input style={field} value={code} onChange={e => setCode(e.target.value.toUpperCase().slice(0,6))} placeholder="6-CHARACTER CODE" maxLength={6} />
        <button style={{ ...action, background: "#314654" }} disabled={busy || code.length !== 6}>JOIN ROOM</button>
      </form>
      <button style={{ ...action, background: "#293842" }} onClick={() => void supabase.auth.signOut()}>SIGN OUT</button>
    </>}
    <p style={{ color: "#e6a7a7", fontSize: 11, minHeight: 28, lineHeight: 1.5 }}>{notice}</p>
    <p style={{ color: "#738793", fontSize: 10, lineHeight: 1.5 }}>Online lobby foundation is connected to Supabase. Do not treat lobby presence as proof of synchronized gameplay.</p>
  </section></main>;
}
