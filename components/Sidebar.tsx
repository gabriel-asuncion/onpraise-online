"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "../utils/supabase/client";
import { useEngine } from "../app/context/EngineContext";
import { useOtaUpdate } from "../app/context/OtaUpdateContext";
import PwaInstallPrompt from "./PwaInstallPrompt";
import { clearOfflineData } from "../lib/offline-db";
import { clearAuthSnapshot } from "../lib/offline-auth";

import { DayPicker, DateRange } from "react-day-picker";
import "react-day-picker/dist/style.css";
import { format, eachDayOfInterval } from "date-fns";
import { QRCodeSVG } from "qrcode.react";
import { createInvitationUrl } from "../lib/invitations";
import { getPublicWebOrigin, toAppPath } from "../lib/app-url";
import {
  SERVICE_POSITIONS,
  formatCooldownDuration,
  getCooldownRemainingMs,
  normalizeServicePosition,
  type ServicePosition,
} from "../lib/positions";

// ✅ SURGICAL FIX: Added YouTube ID extractor
function extractYouTubeID(url: string) {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
}

interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  avatar_url?: string;
  ministries: string[];
  unavailable_dates: string[];
}

interface AssignedSetlist {
  setlistId: string;
  setlistName: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  youtubeId?: string | null; // ✅ SURGICAL FIX: Added field for thumbnail
}

export default function Sidebar({ isNavVisible }: { isNavVisible: boolean }) {
  const supabase = createClient();
  const pathname = usePathname();
  const router = useRouter(); 
  
  const { simulatedRole, simulatedUserId, userTeamId, primaryTeamId, secondaryTeamIds, switchWorkspace } = useEngine();
  const {
    isNative: isNativeAppShell,
    isConfigured: isOtaConfigured,
    webVersion,
    nativeVersion,
    status: otaStatus,
    errorMessage: otaError,
    manifest: otaManifest,
    patchHistory,
    readyUpdate,
    apkUpdate,
    checkForUpdates,
    applyUpdate,
  } = useOtaUpdate();

  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);
  const [activeProfile, setActiveProfile] = useState<UserProfile | null>(null);
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  
  const handleLogout = async () => {
    try {
      clearAuthSnapshot();
      await clearOfflineData();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      router.replace("/login");
    } catch (error) {
      console.error("Error logging out:", error);
      alert("Could not sign out or clear offline downloads. Please try again.");
    }
  };
  
  const [teamNamesMap, setTeamNamesMap] = useState<Record<string, string>>({});
  const [modalJoinCode, setModalJoinCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [copyText, setCopyText] = useState("Copy Link");
  const [teamInviteResult, setTeamInviteResult] = useState<{
    teamId: string;
    url: string | null;
    error: string;
  } | null>(null);
  const [positionStatusResult, setPositionStatusResult] = useState<{
    workspaceId: string;
    status: {
    current_position: string | null;
    pending_request_id: string | null;
    requested_position: string | null;
    pending_submitted_at: string | null;
    cooldown_until: string | null;
    } | null;
  } | null>(null);
  const [requestedPosition, setRequestedPosition] = useState<ServicePosition | "">("");
  const [isSubmittingPositionRequest, setIsSubmittingPositionRequest] = useState(false);
  const [positionRequestMessage, setPositionRequestMessage] = useState("");
  const [positionClock, setPositionClock] = useState<number | null>(null);

  const [isPlaymodeActive, setIsPlaymodeActive] = useState(false);
  const [isUiFocused, setIsUiFocused] = useState(false); 

  const [assignedSetlists, setAssignedSetlists] = useState<AssignedSetlist[]>([]);
  const [isSetlistDrawerOpen, setIsSetlistDrawerOpen] = useState(false);
  const [pendingShareCount, setPendingShareCount] = useState(0);

  // ✅ SURGICAL FIX: Wrapped in useCallback and added Realtime Postgres Listener
  const fetchAssignments = useCallback(async () => {
    if (!simulatedUserId || simulatedUserId === "00000000-0000-0000-0000-000000000000") return;

    try {
      const { data: rosters } = await supabase.from("event_rosters").select("event_id").eq("user_id", simulatedUserId);
      if (!rosters || rosters.length === 0) {
        setAssignedSetlists([]);
        return;
      }
      const eventIds = rosters.map(r => r.event_id);

      const { data: events } = await supabase.from("events").select("id, title, event_date").in("id", eventIds);
      if (!events || events.length === 0) return;

      const { data: setlists } = await supabase.from("setlists").select("id, name, event_id").in("event_id", eventIds);

      // ✅ SURGICAL FIX: Fetch the songs inside these setlists to grab a thumbnail
      let setlistSongsMap: Record<string, any[]> = {};
      if (setlists && setlists.length > 0) {
         const slIds = setlists.map(s => s.id);
         const { data: slSongs } = await supabase
           .from("setlist_songs")
           .select("setlist_id, sequence_order, song:songs(youtube_url)")
           .in("setlist_id", slIds)
           .order("sequence_order", { ascending: true });
           
         if (slSongs) {
           slSongs.forEach(ss => {
             if (!setlistSongsMap[ss.setlist_id]) setlistSongsMap[ss.setlist_id] = [];
             setlistSongsMap[ss.setlist_id].push(ss);
           });
         }
      }

      const combined = (setlists || []).map(sl => {
        const ev = events.find(e => e.id === sl.event_id);
        
        // ✅ SURGICAL FIX: Find the first song with a valid YouTube link
        let ytId = null;
        const songsForThisSl = setlistSongsMap[sl.id] || [];
        for (const ss of songsForThisSl) {
           const url = ss.song?.youtube_url;
           if (url) {
             const match = extractYouTubeID(url);
             if (match) { ytId = match; break; }
           }
        }

        return {
          setlistId: sl.id,
          setlistName: sl.name,
          eventId: ev?.id || "",
          eventTitle: ev?.title || "Unknown Event",
          eventDate: ev?.event_date || new Date().toISOString(),
          youtubeId: ytId // ✅ Attach to payload
        };
      });

      const todayString = new Date().toISOString().split("T")[0];
      const activeAssignments = combined.filter(item => {
        const eventDateStr = item.eventDate.split("T")[0];
        return eventDateStr >= todayString;
      });

      setAssignedSetlists(activeAssignments);
    } catch (err) {
      console.error("Failed to load navigation assignments", err);
    }
  }, [simulatedUserId, supabase]);

  useEffect(() => {
    fetchAssignments();
    
    if (!simulatedUserId || simulatedUserId === "00000000-0000-0000-0000-000000000000") return;

    // ✅ INSTANT SYNC: Listens for any roster insertions/deletions for this specific user
    const rosterChannel = supabase.channel('roster_listener')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_rosters', filter: `user_id=eq.${simulatedUserId}` }, () => {
        fetchAssignments();
      })
      .subscribe();

    return () => { supabase.removeChannel(rosterChannel); };
  }, [fetchAssignments, simulatedUserId, supabase]);

  const fetchPendingPlaylistShares = useCallback(async () => {
    if (!simulatedUserId || simulatedUserId === "00000000-0000-0000-0000-000000000000") {
      setPendingShareCount(0);
      return;
    }
    try {
      const { count, error } = await supabase
        .from("playlist_shares")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", simulatedUserId)
        .eq("status", "pending");
      if (!error) setPendingShareCount(count ?? 0);
    } catch {
      // Table may not exist yet before migration runs
    }
  }, [simulatedUserId, supabase]);

  useEffect(() => {
    void fetchPendingPlaylistShares();
    if (!simulatedUserId || simulatedUserId === "00000000-0000-0000-0000-000000000000") return;

    const shareChannel = supabase
      .channel(`playlist_shares_${simulatedUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "playlist_shares",
          filter: `recipient_id=eq.${simulatedUserId}`,
        },
        () => {
          void fetchPendingPlaylistShares();
        },
      )
      .subscribe();

    const handleLocalRefresh = () => {
      void fetchPendingPlaylistShares();
    };
    window.addEventListener("onpraise-library-shares-updated", handleLocalRefresh);

    return () => {
      window.removeEventListener("onpraise-library-shares-updated", handleLocalRefresh);
      void supabase.removeChannel(shareChannel);
    };
  }, [fetchPendingPlaylistShares, simulatedUserId, supabase]);

  const handleSetlistClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (assignedSetlists.length === 1) {
      router.push(toAppPath(`/setlists/${assignedSetlists[0].setlistId}/live`));
    } else {
      setIsSetlistDrawerOpen(true);
    }
  };

  const fetchActiveProfileContext = useCallback(async () => {
    if (!simulatedUserId) return;
    const { data, error } = await supabase.from("profiles").select("*").eq("id", simulatedUserId).maybeSingle();
    if (!error && data) {
      setActiveProfile({ ...data, ministries: data.ministries || [], unavailable_dates: data.unavailable_dates || [] });
      if (data.team_id || (data.secondary_team_ids && data.secondary_team_ids.length > 0)) {
        const teamIdsToFetch = [data.team_id, ...(data.secondary_team_ids || [])].filter(Boolean);
        if (teamIdsToFetch.length > 0) {
          const { data: teamsData } = await supabase.from("teams").select("id, name").in("id", teamIdsToFetch);
          if (teamsData) {
            const map: Record<string, string> = {};
            teamsData.forEach(t => { map[t.id] = t.name; });
            setTeamNamesMap(map);
          }
        }
      }
    }
  }, [simulatedUserId, supabase]);

  const openAccountModal = useCallback(async () => {
    setTeamInviteResult(null);
    setIsAccountModalOpen(true); 
    await fetchActiveProfileContext(); 
  }, [fetchActiveProfileContext]);

  useEffect(() => {
    if (!isAccountModalOpen || !userTeamId) return;

    let active = true;
    const teamId = userTeamId;

    async function fetchTeamInvite() {
      try {
        const { data, error } = await supabase
          .from("teams")
          .select("join_code")
          .eq("id", teamId)
          .maybeSingle();
        if (error) throw error;

        const inviteUrl = createInvitationUrl(getPublicWebOrigin(), data?.join_code);
        if (!inviteUrl) {
          if (active) setTeamInviteResult({
            teamId,
            url: null,
            error: "A valid invitation code is not available for this team.",
          });
          return;
        }
        if (active) setTeamInviteResult({ teamId, url: inviteUrl, error: "" });
      } catch (error) {
        console.error("Could not load the team's invitation link.", error);
        if (active) setTeamInviteResult({
          teamId,
          url: null,
          error: "We couldn't load the invitation. Please try again later.",
        });
      }
    }

    void fetchTeamInvite();
    return () => { active = false; };
  }, [isAccountModalOpen, userTeamId, supabase]);

  const isLoadingInvite = Boolean(isAccountModalOpen && userTeamId && teamInviteResult?.teamId !== userTeamId);
  const teamInviteUrl = teamInviteResult?.teamId === userTeamId ? teamInviteResult.url : null;
  const inviteLoadError = teamInviteResult?.teamId === userTeamId ? teamInviteResult.error : "";

  useEffect(() => {
    if (!isAccountModalOpen || !userTeamId) return;

    let active = true;
    const workspaceId = userTeamId;
    async function fetchPositionStatus() {
      try {
        const { data, error } = await supabase.rpc("get_my_position_reassignment_status", {
          p_workspace_id: workspaceId,
        });
        if (error) throw error;
        if (active) setPositionStatusResult({ workspaceId, status: data?.[0] || null });
      } catch (error) {
        console.error("Could not load service position status.", error);
        if (active) {
          setPositionStatusResult({ workspaceId, status: null });
          setPositionRequestMessage("Position requests are temporarily unavailable.");
        }
      }
    }

    void fetchPositionStatus();
    return () => { active = false; };
  }, [isAccountModalOpen, userTeamId, supabase]);

  const positionStatus = positionStatusResult?.workspaceId === userTeamId
    ? positionStatusResult.status
    : null;

  useEffect(() => {
    if (!isAccountModalOpen) return;
    const timer = window.setInterval(() => setPositionClock(Date.now()), 60_000);
    const firstTick = window.setTimeout(() => setPositionClock(Date.now()), 1);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(firstTick);
    };
  }, [isAccountModalOpen]);

  const refreshPositionStatus = async () => {
    if (!userTeamId) return;
    const { data, error } = await supabase.rpc("get_my_position_reassignment_status", {
      p_workspace_id: userTeamId,
    });
    if (error) throw error;
    setPositionStatusResult({ workspaceId: userTeamId, status: data?.[0] || null });
  };

  const handleRequestPosition = async () => {
    const position = normalizeServicePosition(requestedPosition);
    if (!position || !userTeamId || positionStatus?.pending_request_id) return;
    if (!window.confirm(`Request to change your position to ${position}? A workspace administrator or moderator must review the request; your current position will not change until it is approved.`)) {
      return;
    }

    setIsSubmittingPositionRequest(true);
    setPositionRequestMessage("");
    try {
      const { error } = await supabase.rpc("create_position_reassignment_request", {
        p_workspace_id: userTeamId,
        p_requested_position: position,
      });
      if (error) throw error;
      setRequestedPosition("");
      await refreshPositionStatus();
      setPositionRequestMessage("Your request has been submitted for review.");
    } catch (error) {
      console.error("Could not submit the service position request.", error);
      setPositionRequestMessage(
        error instanceof Error ? error.message : "The request could not be submitted. Please try again.",
      );
    } finally {
      setIsSubmittingPositionRequest(false);
    }
  };

  const cooldownRemaining = positionClock === null
    ? 0
    : getCooldownRemainingMs(positionStatus?.cooldown_until || null, positionClock);

  useEffect(() => {
    const handlePlaymodeSignal = (e: Event) => setIsPlaymodeActive((e as CustomEvent<boolean>).detail);
    window.addEventListener("onpraise-playmode", handlePlaymodeSignal);

    const handleFocusState = (e: Event) => setIsUiFocused((e as CustomEvent<boolean>).detail);
    window.addEventListener("onpraise-ui-focus", handleFocusState);

    const handleOpenAccount = () => { void openAccountModal(); };
    window.addEventListener("onpraise-open-account", handleOpenAccount as EventListener);

    return () => {
      window.removeEventListener("onpraise-playmode", handlePlaymodeSignal);
      window.removeEventListener("onpraise-ui-focus", handleFocusState);
      window.removeEventListener("onpraise-open-account", handleOpenAccount as EventListener);
    };
  }, [openAccountModal]);

  async function handleJoinFromProfile() {
    if (!modalJoinCode.trim() || !simulatedUserId) return;
    setIsJoining(true);
    try {
      const { data: teamData, error: teamError } = await supabase.from("teams").select("id").eq("join_code", modalJoinCode.toLowerCase().trim()).maybeSingle();
      if (teamError || !teamData) { alert("Invalid join code."); setIsJoining(false); return; }
      const { error: profileError } = await supabase.from("profiles").update({ team_id: teamData.id }).eq("id", simulatedUserId);
      if (profileError) throw profileError;
      window.location.reload();
    } catch (err) {
      console.error(err);
      alert("Something went wrong.");
      setIsJoining(false);
    }
  }

  async function handleCopyJoinLink() {
    if (!teamInviteUrl || teamInviteResult?.teamId !== userTeamId) return;
    try {
      await navigator.clipboard.writeText(teamInviteUrl);
      setCopyText("Link Copied!");
      window.setTimeout(() => setCopyText("Copy Link"), 2000);
    } catch (error) {
      console.error("Could not copy the invitation link.", error);
      if (userTeamId) {
        setTeamInviteResult({
          teamId: userTeamId,
          url: teamInviteUrl,
          error: "Copying the link failed. You can scan the QR code instead.",
        });
      }
    }
  }

  const selectedDatesStr: string[] = [];
  if (dateRange?.from && dateRange?.to) {
    const days = eachDayOfInterval({ start: dateRange.from, end: dateRange.to });
    selectedDatesStr.push(...days.map(d => format(d, 'yyyy-MM-dd')));
  } else if (dateRange?.from) {
    selectedDatesStr.push(format(dateRange.from, 'yyyy-MM-dd'));
  }

  const isRemoving = selectedDatesStr.length > 0 && selectedDatesStr.every(d => activeProfile?.unavailable_dates.includes(d));
  const blockedDates = (activeProfile?.unavailable_dates || []).map(dateStr => {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  });

  async function handleAddBlockoutDateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProfile || selectedDatesStr.length === 0 || isSavingSchedule) return;
    setIsSavingSchedule(true);
    let combinedDates: string[];
    if (isRemoving) combinedDates = activeProfile.unavailable_dates.filter(d => !selectedDatesStr.includes(d));
    else combinedDates = Array.from(new Set([...activeProfile.unavailable_dates, ...selectedDatesStr])).sort();

    const { error } = await supabase.from("profiles").update({ unavailable_dates: combinedDates }).eq("id", activeProfile.id);
    if (!error) {
      setActiveProfile({ ...activeProfile, unavailable_dates: combinedDates });
      setDateRange(undefined); 
    } else {
      alert(`Schedule Save Failed: ${error.message}`);
    }
    setIsSavingSchedule(false);
  }

  const navItems: Array<{
    icon: string;
    label: string;
    href?: string;
    activePattern?: string;
    isAction?: boolean;
    isLibrary?: boolean;
  }> = [
    { icon: "home", label: "Home", href: "/dashboard", activePattern: "/dashboard" },
    { icon: "music_note", label: "Songs", href: "/songs", activePattern: "/songs" },
    { icon: "playlist_play", label: "Setlist", isAction: true },
    { icon: "group", label: "Team", href: "/events", activePattern: "/events" },
    { icon: "library_music", label: "Library", href: "/library", activePattern: "/library", isLibrary: true },
  ];

  return (
    <>
      <aside className={`w-20 h-[100dvh] bg-surface-container-lowest border-r border-outline-variant/30 shrink-0 select-none z-40 sticky top-0 transition-all duration-300 flex-col items-center justify-between hidden md:flex ${isPlaymodeActive ? "-ml-20 opacity-0 pointer-events-none" : "ml-0 opacity-100"}`} suppressHydrationWarning>
        <div className="flex flex-col items-center gap-8 w-full pt-6">
          <div className="h-1" aria-hidden="true" />
          <div className="flex flex-col items-center gap-4 w-full px-2">
            {navItems.map((item) => {
              const normalizedPath = pathname.replace(/\/+$/, "") || "/";
              const isActive = item.isAction
                ? normalizedPath.startsWith("/setlists")
                : item.label === "Team"
                  ? normalizedPath === "/events" || normalizedPath.startsWith("/events/")
                  : normalizedPath.startsWith(item.activePattern!);

              const btnClass = `w-12 h-12 rounded-xl flex items-center justify-center transition-all duration-150 relative cursor-pointer ${
                isActive 
                  ? "bg-surface-container-high text-primary border border-outline-variant/30 scale-100 shadow-sm" 
                  : "bg-transparent text-on-surface-variant hover:bg-surface-bright hover:text-on-surface hover:scale-105 border border-transparent"
              }`;

              const content = (
                <>
                  <span className="material-symbols-outlined text-[24px]">{item.icon}</span>
                  {item.isAction && assignedSetlists.length > 1 && (
                    <span className={`absolute -top-1.5 -right-1.5 text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center shadow-sm border border-surface-container-lowest ${isActive ? "bg-surface-container-highest text-on-surface" : "bg-error text-on-error"}`}>
                      {assignedSetlists.length}
                    </span>
                  )}
                  {item.isLibrary && pendingShareCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 text-[9px] font-black min-w-4 h-4 px-1 rounded-full flex items-center justify-center shadow-sm border border-surface-container-lowest bg-error text-on-error">
                      {pendingShareCount > 9 ? "9+" : pendingShareCount}
                    </span>
                  )}
                </>
              );

              if (item.isAction) return <button key={item.label} onClick={handleSetlistClick} className={btnClass} title={item.label}>{content}</button>;
              return <Link key={item.href} href={item.href!} className={btnClass} title={item.label}>{content}</Link>;
            })}
          </div>
        </div>
      </aside>

      {/* 2. MOBILE VIEWPORT BOTTOM TRAY NAV BAR */}
      <nav 
        className="fixed bottom-0 left-0 right-0 flex flex-col pb-safe bg-[#111113] backdrop-blur-3xl shadow-[0_-8px_32px_rgba(0,0,0,0.85)] md:hidden z-[100000] select-none transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{
          // ✅ SURGICAL FIX: Calculates the exact height of the icons + iOS home bar padding.
          // Slides down just enough to hide the icons, leaving the media player flush to the bottom!
          transform: (!isNavVisible || isUiFocused || isPlaymodeActive) 
            ? "translateY(calc(68px + env(safe-area-inset-bottom, 0px)))" 
            : "translateY(0)"
        }}
      >
        
        {/* ✅ THE GLOBAL PORTAL SLOT: The Media Player securely docks here automatically */}
        <div id="media-player-portal-slot" className="w-full empty:hidden border-b border-white/5 relative z-10"></div>

        {/* Navigation Icons Row (Explicitly 68px tall) */}
        <div className="flex items-center justify-around h-[68px] px-2 relative z-0">
          {navItems.map((item) => {
            const normalizedPath = pathname.replace(/\/+$/, "") || "/";
            const isActive = item.isAction
              ? normalizedPath.startsWith("/setlists")
              : item.label === "Team"
                ? normalizedPath === "/events" || normalizedPath.startsWith("/events/")
                : normalizedPath.startsWith(item.activePattern!);
              
            const btnClass = `flex flex-1 min-w-0 max-w-[76px] flex-col items-center justify-center h-[52px] px-1 rounded-xl transition-all border cursor-pointer ${
              isActive ? "text-primary bg-surface-container-high border-outline-variant/30 shadow-sm" : "text-on-surface-variant border-transparent hover:text-on-surface"
            }`;

            const content = (
              <>
                <div className="relative">
                  <span className="material-symbols-outlined text-[24px] mb-0.5">{item.icon}</span>
                  {item.isAction && assignedSetlists.length > 1 && (
                    <span className={`absolute -top-1.5 -right-2 text-[9px] font-black w-[18px] h-[18px] rounded-full flex items-center justify-center border-2 border-[#111113] shadow-sm ${isActive ? "bg-surface-container-highest text-on-surface" : "bg-error text-on-error"}`}>
                      {assignedSetlists.length}
                    </span>
                  )}
                  {item.isLibrary && pendingShareCount > 0 && (
                    <span className="absolute -top-1.5 -right-2 text-[9px] font-black min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center border-2 border-[#111113] shadow-sm bg-error text-on-error">
                      {pendingShareCount > 9 ? "9+" : pendingShareCount}
                    </span>
                  )}
                </div>
                <span className="font-label-sm text-[10px]">{item.label}</span>
              </>
            );

            if (item.isAction) return <button key={item.label} onClick={handleSetlistClick} className={btnClass}>{content}</button>;
            return <Link key={item.href} href={item.href!} className={btnClass}>{content}</Link>;
          })}
        </div>
      </nav>

      {/* MULTIPLE ASSIGNMENTS DRAWER */}
      {isSetlistDrawerOpen && (
        <div className="fixed inset-0 z-[200000] flex items-end justify-center pb-[80px] p-4 select-none">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsSetlistDrawerOpen(false)} />
          
          <div className="bg-surface-container-low border border-outline-variant/30 w-full max-w-sm rounded-[2rem] shadow-2xl relative z-10 flex flex-col animate-in slide-in-from-bottom-full duration-300 p-6 max-h-[70vh]">
            <button 
              onClick={() => setIsSetlistDrawerOpen(false)} 
              className="absolute top-5 right-5 w-8 h-8 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-bold text-xs flex items-center justify-center transition-colors border border-outline-variant/30 cursor-pointer"
            >
              ✕
            </button>
            
            <h3 className="text-[18px] font-extrabold text-on-surface tracking-tight mb-1">Your Active Plans</h3>
            <p className="text-[12px] text-on-surface-variant mb-4 font-bold">Select an assigned event to enter the cockpit.</p>
            
            <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-3">
              {assignedSetlists.length === 0 && (
                <div className="text-center py-12 flex flex-col items-center gap-3">
                  <span className="material-symbols-outlined text-[32px] text-outline">event_busy</span>
                  <span className="text-on-surface-variant text-[12px] font-bold">No active assignments found.</span>
                </div>
              )}
              {assignedSetlists.map((sl, i) => (
                <div 
                  key={i} 
                  className="p-4 rounded-xl bg-surface-container hover:bg-surface-container-high border border-outline-variant/30 flex flex-col gap-1 transition-colors shadow-sm group relative overflow-hidden z-0"
                >
                  {/* ✅ SURGICAL FIX: YouTube Thumbnail Background Overlay */}
                  {sl.youtubeId && (
                    <div 
                      className="absolute inset-0 z-[-1] opacity-[0.15] pointer-events-none bg-cover bg-center mix-blend-luminosity transition-opacity group-hover:opacity-[0.25]"
                      style={{ backgroundImage: `url('https://img.youtube.com/vi/${sl.youtubeId}/hqdefault.jpg')` }}
                    />
                  )}

                  <div className="flex items-center gap-2 relative z-10">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse shadow-[0_0_8px_rgba(37,99,235,0.6)]"></span>
                    <span className="font-extrabold text-[15px] text-on-surface tracking-tight truncate max-w-[200px]">{sl.eventTitle}</span>
                  </div>
                  <span className="text-[12px] font-bold text-on-surface-variant ml-3.5 relative z-10">{sl.setlistName}</span>
                  
                  <span className="text-[10px] font-black text-outline uppercase tracking-widest ml-3.5 mt-1 flex items-center gap-1 relative z-10">
                    {/* ✅ SURGICAL FIX: Downsized Calendar Icon */}
                    <span className="material-symbols-outlined" style={{ fontSize: '11px' }}>calendar_month</span>
                    {new Date(sl.eventDate).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                  </span>

                  {/* ✅ SURGICAL FIX: Square Action Buttons Overlay with Smaller Icons */}
                  <div className="absolute right-4 bottom-4 flex items-center gap-2 z-10">
                    <button 
                      onClick={() => { setIsSetlistDrawerOpen(false); router.push(toAppPath(`/setlists/${sl.setlistId}/live`)); }}
                      className="w-9 h-9 rounded-lg bg-surface-container-highest border border-outline-variant/40 flex flex-col items-center justify-center text-primary hover:bg-primary hover:text-on-primary hover:border-primary transition-all active:scale-95 shadow-sm cursor-pointer"
                      title="View Setlist"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>queue_music</span>
                    </button>
                    <button 
                      onClick={() => { setIsSetlistDrawerOpen(false); router.push(toAppPath(`/events/${sl.eventId}`)); }}
                      className="w-9 h-9 rounded-lg bg-surface-container-highest border border-outline-variant/40 flex flex-col items-center justify-center text-secondary hover:bg-secondary hover:text-on-secondary hover:border-secondary transition-all active:scale-95 shadow-sm cursor-pointer"
                      title="View Event Cockpit"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>dashboard</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ACCOUNT MODAL */}
      {isAccountModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200000] flex items-center justify-center p-4 sm:p-6 select-none animate-in fade-in duration-150">
          <div className="bg-surface-container rounded-xl md:rounded-[1.5rem] shadow-2xl border border-outline-variant w-full max-w-3xl lg:max-w-4xl p-5 sm:p-6 relative grid grid-cols-1 md:grid-cols-2 gap-6 animate-in zoom-in-95 duration-350 max-h-[90vh] overflow-y-auto overflow-x-hidden custom-scrollbar">
            <button 
              type="button" 
              onClick={() => setIsAccountModalOpen(false)}
              aria-label="Close account modal"
              className="absolute top-4 right-4 sm:top-5 sm:right-5 w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant text-xs font-bold border border-outline-variant flex items-center justify-center hover:text-on-surface hover:bg-surface-bright transition-colors z-50 cursor-pointer"
            >
              ✕
            </button>

            {!activeProfile ? (
              <div className="col-span-1 md:col-span-2 flex flex-col items-center justify-center py-20 gap-4">
                <span className="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></span>
                <span className="text-on-surface-variant font-label-sm uppercase tracking-widest">Loading Account...</span>
              </div>
            ) : (
              <>
                <div className="min-w-0 space-y-5 border-b md:border-b-0 md:border-r pb-6 md:pb-0 md:pr-6 border-outline-variant/30 flex flex-col justify-between">
                  <div className="pr-10 md:pr-0">
                    <div className="flex items-center gap-4">
                      {activeProfile.avatar_url ? (
                        <img src={activeProfile.avatar_url} className="w-16 h-16 rounded-2xl object-cover border border-outline-variant" alt="" />
                      ) : (
                        <div className="w-16 h-16 rounded-2xl bg-primary text-on-primary text-xl font-black flex items-center justify-center shadow-[0_0_16px_rgba(37,99,235,0.3)]">
                          {activeProfile.full_name?.charAt(0)}
                        </div>
                      )}
                      <div>
                        <h3 className="text-xl font-black text-on-surface tracking-tight flex items-center gap-1.5">
                          {activeProfile.full_name}
                          {simulatedRole !== "none" && <span className="bg-amber-500/20 border border-amber-500/40 text-amber-500 text-[8px] font-black px-1.5 py-0.5 rounded uppercase tracking-widest">SIM</span>}
                        </h3>
                        <p className="text-xs text-on-surface-variant font-bold mt-0.5">{activeProfile.email}</p>
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-6">
                      <label className="text-[10px] font-black text-on-surface-variant uppercase tracking-widest block">Qualified Skill Teams</label>
                      <div className="flex flex-wrap gap-1.5">
                        {activeProfile.ministries.map(m => (
                          <span key={m} className="px-3 py-1 bg-surface-container-high border border-outline-variant/50 font-extrabold text-[11px] text-on-surface rounded-full">{m}</span>
                        ))}
                        {activeProfile.ministries.length === 0 && <span className="text-xs italic text-on-surface-variant">No special teams mapped.</span>}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 pt-4 border-t border-outline-variant/30 mt-auto">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-black text-primary uppercase tracking-widest flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
                        Current Branch
                      </label>
                      {userTeamId && (
                        <button
                          onClick={handleCopyJoinLink}
                          disabled={!teamInviteUrl}
                          className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest hover:text-secondary disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          {copyText}
                        </button>
                      )}
                    </div>

                    {userTeamId && (
                      <div className="flex flex-col items-center gap-2 rounded-xl border border-outline-variant/50 bg-surface-container-high p-3">
                        {isLoadingInvite ? (
                          <span className="py-8 text-xs font-semibold text-on-surface-variant" role="status">Loading invitation QR code…</span>
                        ) : teamInviteUrl ? (
                          <>
                            <div className="rounded-lg bg-white p-3" aria-label="Team invitation QR code">
                              <QRCodeSVG
                                value={teamInviteUrl}
                                size={144}
                                level="M"
                                includeMargin
                                bgColor="#ffffff"
                                fgColor="#000000"
                              />
                            </div>
                            <p className="text-center text-[10px] font-bold text-on-surface-variant">
                              Scan to join {new URL(teamInviteUrl).searchParams.get("invite")}
                            </p>
                          </>
                        ) : (
                          <p className="py-6 text-center text-xs font-semibold text-on-surface-variant" role={inviteLoadError ? "alert" : "status"}>
                            {inviteLoadError || "Invitation link unavailable."}
                          </p>
                        )}
                        {inviteLoadError && teamInviteUrl && (
                          <p className="text-center text-[10px] font-semibold text-error" role="alert">{inviteLoadError}</p>
                        )}
                      </div>
                    )}
                    
                    {!userTeamId ? (
                      <div className="bg-surface-container-high border border-outline-variant rounded-xl p-1.5 flex gap-2 shadow-inner">
                        <input
                          type="text"
                          value={modalJoinCode}
                          onChange={(e) => setModalJoinCode(e.target.value)}
                          placeholder="Enter Church ID..."
                          className="flex-1 bg-surface border border-outline-variant/50 rounded-lg px-3 py-2 text-xs font-black uppercase tracking-wider text-on-surface focus:outline-none focus:border-primary transition-all"
                          maxLength={10}
                        />
                        {/* ✅ SURGICAL FIX: Dropped the character threshold from 10 to 5 so standard short-codes activate the button */}
                        <button
                          onClick={handleJoinFromProfile}
                          disabled={isJoining || modalJoinCode.trim().length < 5}
                          className="px-4 bg-primary hover:bg-primary/80 disabled:bg-surface-container-highest disabled:text-outline-variant disabled:cursor-not-allowed text-on-primary text-[10px] font-black uppercase tracking-widest rounded-lg transition-all cursor-pointer"
                        >
                          {isJoining ? "..." : "Join"}
                        </button>
                      </div>
                    ) : secondaryTeamIds && secondaryTeamIds.length > 0 ? (
                      <select 
                        value={userTeamId || ""}
                        onChange={(e) => switchWorkspace(e.target.value)}
                        className="w-full bg-primary-container border border-primary/30 rounded-xl px-3 py-2 text-xs font-black text-on-primary-container outline-none focus:border-primary cursor-pointer shadow-sm transition-all hover:bg-primary-container/80"
                      >
                        <option value={primaryTeamId || ""}>👑 Primary ({teamNamesMap[primaryTeamId || ""] || "Mother Church"})</option>
                        {secondaryTeamIds.map(id => (
                          <option key={id} value={id}>🌐 {teamNamesMap[id] || `Campus: ${id.substring(0, 8)}...`}</option>
                        ))}
                      </select>
                    ) : (
                      <div className="w-full bg-surface-container-high border border-outline-variant rounded-xl px-3 py-2 text-xs font-black text-on-surface-variant shadow-sm cursor-not-allowed flex items-center gap-2">
                        <span className="opacity-75">👑</span> 
                        <span className="truncate">Primary: ({teamNamesMap[primaryTeamId || ""] || "Mother Church"})</span>
                      </div>
                    )}
                  </div>

                  {userTeamId && simulatedRole === "none" && (
                    <section className="space-y-3 rounded-xl border border-outline-variant/50 bg-surface-container-high p-3" aria-labelledby="position-request-heading">
                      <div>
                        <h4 id="position-request-heading" className="text-[10px] font-black uppercase tracking-widest text-on-surface-variant">
                          Service Position
                        </h4>
                        <p className="mt-1 text-xs font-bold text-on-surface">
                          Current: {positionStatus?.current_position || "No position assigned (Member access)"}
                        </p>
                      </div>

                      {positionStatus?.pending_request_id ? (
                        <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs">
                          <p className="font-black uppercase tracking-wider text-amber-300">Pending</p>
                          <p className="mt-1 text-on-surface">
                            Requested: <span className="font-bold">{positionStatus.requested_position}</span>
                          </p>
                          {positionStatus.pending_submitted_at && (
                            <p className="mt-1 text-[10px] text-on-surface-variant">
                              Submitted {new Date(positionStatus.pending_submitted_at).toLocaleDateString()}
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          {cooldownRemaining > 0 && (
                            <p className="text-[11px] font-semibold text-amber-300" role="status">
                              You can request another change in {formatCooldownDuration(cooldownRemaining)}.
                            </p>
                          )}
                          <label htmlFor="position-request-select" className="sr-only">Choose a requested service position</label>
                          <select
                            id="position-request-select"
                            value={requestedPosition}
                            onChange={(event) => setRequestedPosition(normalizeServicePosition(event.target.value) || "")}
                            disabled={cooldownRemaining > 0 || !positionStatus}
                            className="h-10 w-full rounded-lg border border-outline-variant bg-surface px-3 text-xs text-on-surface disabled:opacity-50"
                          >
                            <option value="">Request a different position…</option>
                            {SERVICE_POSITIONS.map((position) => (
                              <option key={position} value={position}>{position}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleRequestPosition()}
                            disabled={!requestedPosition || isSubmittingPositionRequest || cooldownRemaining > 0 || !positionStatus}
                            className="w-full rounded-lg bg-primary px-3 py-2 text-[10px] font-black uppercase tracking-widest text-on-primary disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isSubmittingPositionRequest ? "Submitting…" : "Request Position Change"}
                          </button>
                        </>
                      )}
                      {positionRequestMessage && (
                        <p className="text-[11px] font-semibold text-on-surface-variant" role="status">{positionRequestMessage}</p>
                      )}
                      <p className="text-[10px] leading-relaxed text-on-surface-variant">
                        Requests require administrator or moderator approval. Your position stays unchanged until approved.
                      </p>
                    </section>
                  )}
                </div>

                <div className="min-w-0 space-y-4 flex flex-col justify-between">
                  <div className="pr-11">
                    <h4 className="text-[16px] font-black text-on-surface tracking-tight flex items-center gap-1.5">
                      📅 Blockout Schedule Manager
                    </h4>
                    <p className="text-[11px] font-bold text-on-surface-variant mt-0.5">
                      Flag dates you are unavailable to serve to automatically filter yourself out of roster line-ups.
                    </p>
                  </div>

                  <form onSubmit={handleAddBlockoutDateSubmit} className="pt-2 flex flex-col items-center flex-1 justify-center">
                    <div className="bg-surface border border-outline-variant rounded-2xl p-2 sm:p-3 w-full overflow-x-auto flex justify-center shadow-inner">
                      <DayPicker
                        mode="range"
                        selected={dateRange}
                        onSelect={setDateRange}
                        className="!m-0 text-xs font-bold font-sans text-on-surface"
                        modifiers={{ blocked: blockedDates }}
                        modifiersClassNames={{
                          selected: "bg-primary text-on-primary rounded-md shadow-md",
                          range_middle: "!bg-primary-container !text-on-primary-container !rounded-none",
                          range_start: "bg-primary text-on-primary rounded-l-md",
                          range_end: "bg-primary text-on-primary rounded-r-md",
                          today: "text-secondary font-black",
                          blocked: "text-error font-black bg-error/10 border border-error/20 line-through decoration-error", 
                        }}
                      />
                    </div>
                    
                    <button 
                      type="submit"
                      disabled={isSavingSchedule || selectedDatesStr.length === 0}
                      className={`w-full py-3 mt-4 font-black text-xs rounded-xl shadow-md uppercase tracking-wider transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                        isRemoving ? "bg-error text-on-error hover:bg-error/80" : "bg-surface-bright text-on-surface hover:bg-primary border border-outline-variant hover:border-primary hover:text-on-primary"
                      }`}
                    >
                      {isSavingSchedule 
                        ? "Syncing..." 
                        : isRemoving 
                          ? `Remove Block (${selectedDatesStr.length})` 
                          : dateRange?.to ? "Block Range" : "Block Date"}
                    </button>
                  </form>

                  <div className="mt-4 pt-4 border-t border-outline-variant/30 space-y-3">
                    <section
                      className="rounded-xl border border-outline-variant/50 bg-surface-container-high p-3 space-y-2.5"
                      aria-labelledby="app-version-heading"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4
                            id="app-version-heading"
                            className="text-[10px] font-black uppercase tracking-widest text-on-surface-variant"
                          >
                            App Version
                          </h4>
                          <p className="mt-0.5 text-xs font-extrabold text-on-surface">
                            v{webVersion}{" "}
                            <span className="text-[10px] font-bold text-on-surface-variant">
                              ({isNativeAppShell ? `APK ${nativeVersion}` : "Web"})
                            </span>
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                            otaStatus === "ready"
                              ? "bg-emerald-500/15 text-emerald-400"
                              : otaStatus === "apk_required"
                                ? "bg-amber-500/15 text-amber-300"
                                : otaStatus === "error"
                                  ? "bg-error/15 text-error"
                                  : "bg-surface text-on-surface-variant"
                          }`}
                        >
                          {otaStatus === "checking"
                            ? "Checking…"
                            : otaStatus === "downloading"
                              ? "Downloading…"
                              : otaStatus === "ready"
                                ? `v${readyUpdate?.manifest.version} Ready`
                                : otaStatus === "apk_required"
                                  ? "APK Needed"
                                  : otaStatus === "up_to_date"
                                    ? "Up to date"
                                    : otaStatus === "error"
                                      ? "Check failed"
                                      : isNativeAppShell
                                        ? "Ready"
                                        : "Latest"}
                        </span>
                      </div>

                      {otaError && (
                        <p className="text-[11px] font-semibold text-error" role="alert">
                          {otaError}
                        </p>
                      )}

                      {patchHistory.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowReleaseNotes(true)}
                          className="text-[10px] font-black uppercase tracking-wider text-primary hover:underline cursor-pointer"
                        >
                          View Patch Notes ({patchHistory.length})
                        </button>
                      )}

                      {isNativeAppShell && (
                        <div className="flex flex-wrap gap-2 pt-0.5">
                          {readyUpdate ? (
                            <button
                              type="button"
                              onClick={() => void applyUpdate()}
                              className="w-full rounded-lg bg-primary px-3 py-2 text-[10px] font-black uppercase tracking-widest text-on-primary shadow-sm cursor-pointer"
                            >
                              Restart &amp; Apply v{readyUpdate.manifest.version}
                            </button>
                          ) : apkUpdate ? (
                            <a
                              href={apkUpdate.apkUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="w-full rounded-lg bg-amber-400 px-3 py-2 text-center text-[10px] font-black uppercase tracking-widest text-zinc-950 shadow-sm"
                            >
                              Download APK v{apkUpdate.version}
                            </a>
                          ) : null}

                          <button
                            type="button"
                            disabled={!isOtaConfigured || otaStatus === "checking" || otaStatus === "downloading"}
                            onClick={() => void checkForUpdates({ manual: true })}
                            className="flex-1 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-[10px] font-black uppercase tracking-widest text-on-surface hover:bg-surface-bright disabled:opacity-40 cursor-pointer"
                          >
                            {otaStatus === "checking" || otaStatus === "downloading" ? "Updating…" : "Check Update"}
                          </button>
                          <button
                            type="button"
                            disabled={!isOtaConfigured || otaStatus === "checking" || otaStatus === "downloading"}
                            onClick={() => void checkForUpdates({ manual: true, force: true })}
                            title="Force download and stage the latest OTA bundle"
                            className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-[10px] font-black uppercase tracking-widest text-on-surface-variant hover:text-on-surface hover:bg-surface-bright disabled:opacity-40 cursor-pointer"
                          >
                            Force
                          </button>
                        </div>
                      )}
                    </section>

                    <div><PwaInstallPrompt /></div>
                    <button 
                      type="button" 
                      onClick={handleLogout}
                      className="w-full py-3 bg-error/10 border border-error/20 hover:bg-error hover:text-on-error text-error font-black text-[11px] uppercase tracking-widest rounded-xl transition-colors shadow-sm cursor-pointer"
                    >
                      Sign Out
                    </button>
                  </div>
                </div>
              </>
            )}

          </div>

          {showReleaseNotes && (
            <div
              className="fixed inset-0 z-[250000] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in duration-150"
              onClick={() => setShowReleaseNotes(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="patch-notes-modal-title"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-lg max-h-[80vh] flex flex-col rounded-2xl border border-outline-variant bg-surface-container shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
              >
                <div className="flex items-center justify-between gap-3 border-b border-outline-variant/30 px-5 py-4 shrink-0">
                  <div>
                    <h3 id="patch-notes-modal-title" className="text-base font-black tracking-tight text-on-surface">
                      Patch Notes
                    </h3>
                    <p className="text-[11px] font-semibold text-on-surface-variant">
                      Full release history for OnPraise Online
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowReleaseNotes(false)}
                    aria-label="Close patch notes"
                    className="w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant text-xs font-bold border border-outline-variant flex items-center justify-center hover:text-on-surface hover:bg-surface-bright transition-colors cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-6">
                  {patchHistory.map((release) => (
                    <section key={release.version} className="space-y-2.5 border-b border-outline-variant/20 pb-5 last:border-b-0 last:pb-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <h4 className="text-sm font-black tracking-tight text-on-surface">
                          What change in {release.version}
                        </h4>
                        {release.releaseDate && (
                          <span className="font-mono text-[10px] font-bold text-on-surface-variant shrink-0">
                            {release.releaseDate}
                          </span>
                        )}
                      </div>
                      <ul className="space-y-1.5 text-xs text-on-surface-variant">
                        {release.changelog.map((item, idx) => (
                          <li key={`${release.version}-${idx}`} className="flex items-start gap-2 leading-relaxed">
                            <span className="text-primary font-black shrink-0">-</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}