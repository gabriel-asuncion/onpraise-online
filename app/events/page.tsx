"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../utils/supabase/client";
import FloatingActionMenu from "../../components/FloatingActionMenu";
import { useEngine } from "../context/EngineContext";
import { getUserTeam, getAllProfiles } from "../../utils/supabase/actions";
import PageSkeleton from '../../components/PageSkeleton';
import { toAppPath } from "../../lib/app-url";

interface EventItem { 
  id: string; 
  title: string; 
  event_date: string; 
  description: string; 
  service_type?: string; 
}

interface TeamMemberRow {
  id: string;
  event_id: string;
  user_id: string;
  role: string;
}

interface DBProfile {
  id: string;
  full_name: string;
}

const SERVICE_TYPE_PRESETS = ["Midweek Service", "Divine Service", "Camp", "Concert", "Fellowship"];
const EVENT_KEYWORD_SUGGESTIONS = [
  { token: ":participant:", hint: "Filter by an assigned team member" },
  { token: ":service:", hint: "Filter by service preset" },
  { token: ":date-from:", hint: "Start date in YYYY-MM-DD format" },
  { token: ":date-to:", hint: "End date in YYYY-MM-DD format" },
  { token: ":status:", hint: "Filter by Active or Inactive" },
];

export default function EventsManagerPage() {
  const supabase = createClient();
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const { activeRole, userTeamId } = useEngine();

  const [team, setTeam] = useState<any>(null);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [rosterAllocations, setRosterAllocations] = useState<TeamMemberRow[]>([]);
  const [allProfiles, setAllProfiles] = useState<DBProfile[]>([]);
  const [loading, setLoading] = useState(true);

  // Advanced Matrix Filtering States
  const [searchQuery, setSearchQuery] = useState("");
  const [filterServiceType, setFilterServiceType] = useState("All");
  const [filterStartDate, setFilterStartDate] = useState("");
  const [filterEndDate, setFilterEndDate] = useState("");
  const [filterParticipantQuery, setFilterParticipantQuery] = useState("");
  const [filterPlanStatus, setFilterPlanStatus] = useState("All");
  const [editingFilter, setEditingFilter] = useState<string | null>(null);

  // Create Event Modal States
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState(() => {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`; // Outputs exactly "2026-08-20" today
  });
  const [eventServiceType, setEventServiceType] = useState("Divine Service");
  const [eventDesc, setEventDesc] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // ✅ SURGICAL ADDITION: Unsaved Changes Modal State
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  const currentSystemDateString = useMemo(() => {
    return new Date().toISOString().split("T")[0]; 
  }, []);

  const isAnyFilterActive = useMemo(() => {
    return (
      searchQuery.trim() !== "" ||
      filterServiceType !== "All" ||
      filterStartDate !== "" ||
      filterEndDate !== "" ||
      filterParticipantQuery !== "" ||
      filterPlanStatus !== "All"
    );
  }, [searchQuery, filterServiceType, filterStartDate, filterEndDate, filterParticipantQuery, filterPlanStatus]);

  async function loadEventsData() {
    try {
      const userTeam = await getUserTeam();
      setTeam(userTeam || { id: "00000000-0000-0000-0000-000000000000", name: "OnPraise Ministry Team" });

      let query = supabase
        .from("events")
        .select("*")
        .order("event_date", { ascending: true });

      if (userTeamId) {
        query = query.eq("team_id", userTeamId); 
      }

      const { data: records, error } = await query;
      if (!error && records) setEvents(records);

      const { data: eventRoster } = await supabase
        .from("event_rosters")
        .select("id, event_id, user_id, role");
      if (eventRoster) setRosterAllocations(eventRoster as TeamMemberRow[]);

      const profilesData = await getAllProfiles();
      if (profilesData) setAllProfiles(profilesData as DBProfile[]);

    } catch (err) {
      console.error("Failed to aggregate layout nodes:", err);
    } finally {
      setLoading(false);
    }
  }

  // ✅ SURGICAL ADDITION: Safely handle modal closure
  function handleCloseModalRequest() {
    // Check if any form fields have been touched/modified
    if (eventTitle.trim() !== "" || eventDesc.trim() !== "") {
      setShowExitConfirm(true);
    } else {
      setIsCreateModalOpen(false);
    }
  }

  // ✅ SURGICAL ADDITION: Force close discarding changes
  function forceCloseDiscardingChanges() {
    setShowExitConfirm(false);
    setIsCreateModalOpen(false);
    setEventTitle("");
    setEventDesc("");
    setEventServiceType("Divine Service");
    setEventDate("2026-06-12");
  }

  async function handleCreateEventSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!eventTitle.trim()) return;
    setIsSubmitting(true);

    const payload: any = {
      title: eventTitle.trim(),
      event_date: eventDate,
      service_type: eventServiceType, 
      description: eventDesc.trim() || "Worship gathering event plan block."
    };

    if (userTeamId) {
      payload.team_id = userTeamId;
    }

    try {
      const { data, error } = await supabase
        .from("events")
        .insert(payload)
        .select()
        .maybeSingle();

      if (error) {
        alert(`Supabase DB Error: ${error.message}`);
        return;
      }

      if (data) {
        setIsCreateModalOpen(false);
        setEventTitle("");
        setEventDesc("");
        setEventServiceType("Divine Service");
        await loadEventsData();
        router.push(toAppPath(`/events/${data.id}`));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  }

  useEffect(() => {
    loadEventsData();
  }, [userTeamId]);

  const parsedFilteredEventsGrid = events.filter(evt => {
    const cleanEvtDate = evt.event_date ? evt.event_date.split("T")[0] : "2026-06-12";
    const isPlanExpired = cleanEvtDate < currentSystemDateString;
    const computedStatus = isPlanExpired ? "Inactive" : "Active";

    if (searchQuery && !evt.title.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    if (filterServiceType !== "All" && evt.service_type?.toLowerCase() !== filterServiceType.toLowerCase()) return false;
    if (filterStartDate && cleanEvtDate < filterStartDate) return false;
    if (filterEndDate && cleanEvtDate > filterEndDate) return false;

    if (filterParticipantQuery.trim()) {
      const participantQuery = filterParticipantQuery.trim().toLowerCase();
      const matchingUserIds = new Set(
        allProfiles
          .filter(profile => profile.full_name?.toLowerCase().includes(participantQuery))
          .map(profile => profile.id),
      );
      const isUserAssignedToThisEvent = rosterAllocations.some(
        member => member.event_id === evt.id && matchingUserIds.has(member.user_id),
      );
      if (!isUserAssignedToThisEvent) return false;
    }

    if (filterPlanStatus !== "All" && computedStatus !== filterPlanStatus) return false;

    return true;
  }).sort((left, right) => {
    const leftDate = left.event_date ? left.event_date.split("T")[0] : "";
    const rightDate = right.event_date ? right.event_date.split("T")[0] : "";
    const leftIsActive = leftDate >= currentSystemDateString;
    const rightIsActive = rightDate >= currentSystemDateString;

    if (leftIsActive !== rightIsActive) return leftIsActive ? -1 : 1;
    return rightDate.localeCompare(leftDate);
  });

  const getFilterValue = (filterKey: string) => {
    if (filterKey === "participant") return filterParticipantQuery;
    if (filterKey === "service") return filterServiceType === "All" ? "" : filterServiceType;
    if (filterKey === "date-from") return filterStartDate;
    if (filterKey === "date-to") return filterEndDate;
    if (filterKey === "status") return filterPlanStatus === "All" ? "" : filterPlanStatus;
    return "";
  };

  const setFilterValue = (filterKey: string, value: string) => {
    if (filterKey === "participant") setFilterParticipantQuery(value);
    else if (filterKey === "service") setFilterServiceType(value || "All");
    else if (filterKey === "date-from") setFilterStartDate(value);
    else if (filterKey === "date-to") setFilterEndDate(value);
    else if (filterKey === "status") setFilterPlanStatus(value || "All");
  };

  const handleSearchInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    const match = value.match(/:(participant|service|date-from|date-to|status):/i);
    if (!match) {
      setSearchQuery(value);
      return;
    }

    const filterKey = match[1].toLowerCase();
    const beforeToken = value.substring(0, match.index).trim();
    const afterToken = value.substring(match.index! + match[0].length).trim();
    setFilterValue(filterKey, afterToken);
    setEditingFilter(filterKey);
    setSearchQuery(beforeToken);
    window.setTimeout(() => document.getElementById(`event-filter-${filterKey}`)?.focus(), 50);
  };

  const typingWords = searchQuery.split(/\s+/);
  const activeWordFragment = typingWords[typingWords.length - 1] || "";
  const shouldShowKeywordSuggestions = activeWordFragment.startsWith(":");
  const filteredKeywordSuggestions = EVENT_KEYWORD_SUGGESTIONS.filter(item =>
    item.token.toLowerCase().includes(activeWordFragment.toLowerCase()),
  );

  const handleSelectKeyword = (token: string) => {
    const filterKey = token.replaceAll(":", "");
    const words = [...typingWords];
    words.pop();
    setSearchQuery(words.join(" ").trim());
    setEditingFilter(filterKey);
    window.setTimeout(() => document.getElementById(`event-filter-${filterKey}`)?.focus(), 50);
  };

  const renderFilterChip = (token: string, filterKey: string, datalistId?: string) => {
    const value = getFilterValue(filterKey);
    const isEditing = editingFilter === filterKey;
    if (!value && !isEditing) return null;

    return (
      <div
        key={filterKey}
        onClick={() => {
          setEditingFilter(filterKey);
          window.setTimeout(() => document.getElementById(`event-filter-${filterKey}`)?.focus(), 50);
        }}
        className={`inline-flex items-center gap-1 bg-surface-container-high border text-on-surface text-[10px] font-black px-2 py-0.5 rounded-full shadow-sm cursor-pointer transition-all ${isEditing ? "ring-2 ring-blue-500/30 border-blue-500 scale-105" : "border-outline-variant/30 hover:border-blue-500/50"}`}
      >
        <span className="opacity-50 font-mono text-[9px]">{token}</span>
        {isEditing ? (
          <input
            id={`event-filter-${filterKey}`}
            list={datalistId}
            value={value}
            onChange={(event) => setFilterValue(filterKey, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                setEditingFilter(null);
                window.setTimeout(() => searchInputRef.current?.focus(), 50);
              } else if (event.key === "Backspace" && !value) {
                setEditingFilter(null);
                window.setTimeout(() => searchInputRef.current?.focus(), 50);
              }
            }}
            onBlur={() => setEditingFilter(null)}
            className="bg-transparent outline-none min-w-[15px] max-w-[120px] text-on-surface"
            style={{ width: `${Math.max(1, value.length)}ch` }}
          />
        ) : (
          <span className="max-w-[96px] truncate">{value}</span>
        )}
        <button
          type="button"
          aria-label={`Clear ${filterKey} filter`}
          onClick={(event) => {
            event.stopPropagation();
            setFilterValue(filterKey, "");
            setEditingFilter(null);
            window.setTimeout(() => searchInputRef.current?.focus(), 50);
          }}
          className="text-[10px] ml-0.5 font-bold text-outline hover:text-error"
        >
          ×
        </button>
      </div>
    );
  };

  function handleResetAllFiltersTrigger() {
    setSearchQuery("");
    setFilterServiceType("All");
    setFilterStartDate("");
    setFilterEndDate("");
    setFilterParticipantQuery("");
    setFilterPlanStatus("All");
    setEditingFilter(null);
  }


  if (loading) {
  return <PageSkeleton message="LOADING EVENTS LIST..." variant="events" />;
}

  return (
    <div className="h-full w-full flex flex-col bg-[#f8f9fa] relative animate-in fade-in duration-200">

      <section className="w-full flex-shrink-0 bg-white border-b border-zinc-200 px-4 md:px-8 py-3 md:py-4">
        <div className="max-w-7xl mx-auto w-full relative">
          <datalist id="event-participant-suggestions">
            {allProfiles.map(profile => profile.full_name && (
              <option key={profile.id} value={profile.full_name} />
            ))}
          </datalist>
          <div
            className="flex flex-wrap items-center w-full min-h-11 bg-zinc-50 border border-zinc-200/80 rounded-xl px-3 py-2 font-bold text-zinc-800 focus-within:border-blue-500 focus-within:bg-white transition-all shadow-inner text-xs gap-1.5"
            onClick={() => searchInputRef.current?.focus()}
          >
            <span className="material-symbols-outlined text-zinc-400 !text-[18px]">search</span>
            {renderFilterChip(":participant:", "participant", "event-participant-suggestions")}
            {renderFilterChip(":service:", "service")}
            {renderFilterChip(":date-from:", "date-from")}
            {renderFilterChip(":date-to:", "date-to")}
            {renderFilterChip(":status:", "status")}
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={handleSearchInputChange}
              placeholder="Search events or type a command... (e.g. :participant:)"
              aria-label="Search events"
              className="flex-1 min-w-[150px] bg-transparent outline-none text-xs text-zinc-800 placeholder:text-zinc-400"
            />
            {isAnyFilterActive && (
              <button
                type="button"
                onClick={handleResetAllFiltersTrigger}
                className="text-zinc-400 hover:text-red-500 transition-colors"
                aria-label="Clear event filters"
                title="Clear filters"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            )}
          </div>
          {shouldShowKeywordSuggestions && filteredKeywordSuggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-2 bg-white border border-zinc-200 rounded-xl shadow-2xl p-2 z-[99999] flex flex-col gap-0.5 max-h-48 overflow-y-auto custom-scrollbar">
              {filteredKeywordSuggestions.map(item => (
                <button
                  key={item.token}
                  type="button"
                  onClick={() => handleSelectKeyword(item.token)}
                  className="w-full flex items-center justify-between text-left p-2 rounded-lg hover:bg-zinc-50 transition-colors cursor-pointer"
                >
                  <span className="text-xs font-mono font-black text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded-md">{item.token}</span>
                  <span className="text-[10px] font-bold text-zinc-500 text-right">{item.hint}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <main className="flex-1 overflow-y-auto p-4 md:p-8 custom-scrollbar pb-24 md:pb-8 w-full">
        <div className="max-w-7xl w-full">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6 content-start">
            {parsedFilteredEventsGrid.map((evt) => {
              const cleanEvtDate = evt.event_date ? evt.event_date.split("T")[0] : "2026-06-12";
              const isPlanExpired = cleanEvtDate < currentSystemDateString;

              return (
                <div 
                  key={evt.id}
                  onClick={() => router.push(toAppPath(`/events/${evt.id}`))}
                  className={`bg-white border border-zinc-200 p-5 rounded-2xl hover:border-blue-500 hover:shadow-md transition-all cursor-pointer shadow-sm flex flex-col justify-between min-h-[165px] group relative overflow-hidden ${
                    isPlanExpired ? "opacity-75 bg-zinc-50/50 hover:bg-zinc-50" : ""
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                      {isPlanExpired ? (
                        <span className="bg-zinc-100 border border-zinc-200 text-zinc-500 font-black text-[9px] uppercase tracking-wider px-2.5 py-0.5 rounded-full block w-fit">
                          🚫 Inactive Plan
                        </span>
                      ) : (
                        <span className="bg-blue-50 border border-blue-100 text-blue-600 font-black text-[9px] uppercase tracking-wider px-2.5 py-0.5 rounded-full block w-fit shadow-sm">
                          ⚡ Active Plan Workspace
                        </span>
                      )}

                      {evt.service_type && (
                        <span className="bg-zinc-50 border text-zinc-600 font-extrabold text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wide block w-fit">
                          {evt.service_type}
                        </span>
                      )}
                    </div>
                    
                    <h4 className="font-bold text-lg text-zinc-900 tracking-tight leading-tight group-hover:text-blue-600 transition-colors" style={{ fontFamily: "Georgia, serif" }}>
                      {evt.title}
                    </h4>
                    {evt.description && <p className="text-xs font-medium text-zinc-400 mt-2 line-clamp-2 leading-relaxed">{evt.description}</p>}
                  </div>
                  
                  <div className="pt-4 border-t border-zinc-100 flex justify-between items-center text-[11px] font-bold text-zinc-400 mt-4 select-none">
                    {/* ✅ SURGICAL FIX: Replaced Unicode emoji with Material Symbol */}
                    <div className={`flex items-center gap-1.5 ${isPlanExpired ? "text-zinc-400 line-through" : "text-zinc-500 font-black tracking-tight"}`}>
                      <span className="material-symbols-outlined !text-[16px]">calendar_month</span>
                      <span>{cleanEvtDate}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {parsedFilteredEventsGrid.length === 0 && (
              <div className="col-span-full py-16 text-center text-xs font-semibold italic text-zinc-400 select-none border border-dashed border-zinc-200 rounded-2xl bg-white shadow-sm w-full">
                No Event Coordinates Match Filters. Try resetting your query parameters.
              </div>
            )}
          </div>
        </div>
      </main>

      <FloatingActionMenu
        label="Open event actions"
        colorClassName="bg-blue-600 hover:bg-blue-700 text-white border-blue-500/30"
        actions={[
          ...(["admin", "moderator"].includes(activeRole) ? [{
            label: "Add Event",
            icon: "event",
            onClick: () => setIsCreateModalOpen(true),
          }] : []),
          ...(activeRole === "admin" ? [{
            label: "Create Team",
            icon: "group_add",
            onClick: () => router.push("/events/create-team"),
          }] : []),
        ]}
      />

      {/* --- CREATE NEW EVENT DIALOG MODAL PANEL --- */}
      {isCreateModalOpen && (
        // ✅ SURGICAL ADDITION: Backdrop onClick triggers handleCloseModalRequest
        <div 
          className="fixed inset-0 bg-zinc-950/60 backdrop-blur-sm z-[140000] flex items-center justify-center p-4"
          onClick={handleCloseModalRequest}
        >
          {/* ✅ SURGICAL ADDITION: onClick={(e) => e.stopPropagation()} prevents form clicks from bubbling to backdrop */}
          <form 
            onSubmit={handleCreateEventSubmit} 
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[2rem] shadow-2xl w-full max-w-md p-6 relative flex flex-col space-y-4 animate-in zoom-in-95 duration-150"
          >
            <button type="button" onClick={handleCloseModalRequest} className="absolute top-6 right-6 w-8 h-8 rounded-full bg-zinc-100 text-zinc-500 font-bold text-xs flex items-center justify-center transition-colors hover:bg-zinc-200">✕</button>
            <h3 className="text-xl font-black text-zinc-900 tracking-tight">Create Event Block</h3>
            
            <div className="space-y-1">
              <label className="text-[10px] font-black text-zinc-400 uppercase block tracking-wider">Event Title</label>
              <input type="text" required placeholder="e.g., June - week#1" value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:border-blue-500 focus:bg-white transition-colors" />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-zinc-400 uppercase block tracking-wider">Type of Service Preset</label>
              <select 
                value={eventServiceType} 
                onChange={(e) => setEventServiceType(e.target.value)} 
                className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:border-blue-500 focus:bg-white transition-colors cursor-pointer"
              >
                {SERVICE_TYPE_PRESETS.map(preset => <option key={preset} value={preset}>{preset}</option>)}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-zinc-400 uppercase block tracking-wider">Target Service Date</label>
              <input type="date" required value={eventDate} onChange={(e) => setEventDate(e.target.value)} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:border-blue-500 focus:bg-white transition-colors" />
            </div>
            
            <div className="space-y-1">
              <label className="text-[10px] font-black text-zinc-400 uppercase block tracking-wider">Summary Description</label>
              <textarea placeholder="Details text notes parameters..." value={eventDesc} onChange={(e) => setEventDesc(e.target.value)} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm font-semibold outline-none h-20 resize-none focus:border-blue-500 focus:bg-white transition-colors custom-scrollbar" />
            </div>
            
            <button type="submit" disabled={isSubmitting} className="w-full bg-blue-600 hover:bg-blue-700 text-white font-black py-3.5 rounded-xl text-xs uppercase tracking-widest shadow-md transition-all active:scale-95 disabled:opacity-50 mt-2">
              {isSubmitting ? "Creating..." : "Instantiate Event Block"}
            </button>
          </form>
        </div>
      )}

      {/* ✅ SURGICAL ADDITION: Unsaved Changes Warning Modal */}
      {showExitConfirm && (
        <div className="fixed inset-0 bg-zinc-950/40 backdrop-blur-sm z-[150000] flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center border border-zinc-200">
            <h3 className="text-lg font-black text-zinc-900 mb-2 tracking-tight">Discard changes?</h3>
            <p className="text-xs text-zinc-500 font-medium mb-6">You have unsaved details in your event block. Are you sure you want to close and lose this data?</p>
            <div className="flex gap-3">
              <button 
                onClick={() => setShowExitConfirm(false)}
                className="flex-1 py-2.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold text-xs rounded-xl transition-colors"
              >
                Keep Editing
              </button>
              <button 
                onClick={forceCloseDiscardingChanges}
                className="flex-1 py-2.5 bg-red-500 hover:bg-red-600 text-white font-bold text-xs rounded-xl shadow-sm transition-colors"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}