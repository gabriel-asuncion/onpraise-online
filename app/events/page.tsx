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
    <div className="h-full w-full overflow-hidden flex flex-col relative bg-surface font-sans text-on-surface animate-in fade-in duration-200">

      <section className="px-4 md:px-6 py-3 flex flex-col gap-3 bg-surface z-50 shrink-0 border-b border-outline-variant/30">
        <div className="w-full relative">
          <datalist id="event-participant-suggestions">
            {allProfiles.map(profile => profile.full_name && (
              <option key={profile.id} value={profile.full_name} />
            ))}
          </datalist>
          <div
            className="flex flex-wrap items-center w-full bg-surface-container-low rounded-xl px-4 py-2.5 shadow-inner border border-outline-variant/30 gap-1.5 focus-within:bg-surface-container focus-within:border-secondary transition-all cursor-text"
            onClick={() => searchInputRef.current?.focus()}
          >
            <span className="material-symbols-outlined text-outline !text-[18px] mr-1">search</span>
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
              className="flex-1 min-w-[150px] bg-transparent text-[13px] font-semibold text-on-surface placeholder:text-outline focus:outline-none"
            />
            {isAnyFilterActive && (
              <button
                type="button"
                onClick={handleResetAllFiltersTrigger}
                className="text-outline hover:text-on-surface transition-colors flex items-center cursor-pointer ml-auto"
                aria-label="Clear event filters"
                title="Clear filters"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            )}
          </div>
          {shouldShowKeywordSuggestions && filteredKeywordSuggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-2 bg-surface-container-high border border-outline-variant/50 rounded-2xl shadow-2xl p-2 z-[99999] flex flex-col gap-0.5 max-h-48 overflow-y-auto custom-scrollbar animate-in slide-in-from-top-2 duration-150">
              {filteredKeywordSuggestions.map(item => (
                <button
                  key={item.token}
                  type="button"
                  onClick={() => handleSelectKeyword(item.token)}
                  className="w-full flex items-center justify-between text-left p-2 rounded-xl hover:bg-surface-bright transition-colors cursor-pointer group"
                >
                  <span className="text-xs font-mono font-black text-secondary bg-secondary-container/20 border border-secondary/20 px-1.5 py-0.5 rounded-lg">{item.token}</span>
                  <span className="text-[10px] font-bold text-on-surface-variant text-right group-hover:text-on-surface">{item.hint}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 pb-safe-bottom-stage custom-scrollbar w-full">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 w-full content-start">
          {parsedFilteredEventsGrid.map((evt) => {
            const cleanEvtDate = evt.event_date ? evt.event_date.split("T")[0] : "2026-06-12";
            const isPlanExpired = cleanEvtDate < currentSystemDateString;

            return (
              <article
                key={evt.id}
                onClick={() => router.push(toAppPath(`/events/${evt.id}`))}
                className={`bg-surface-container-low border border-outline-variant/30 p-4 md:p-5 rounded-2xl hover:border-primary/50 transition-all duration-200 cursor-pointer shadow-sm flex flex-col justify-between min-h-[168px] group relative overflow-hidden ${
                  isPlanExpired ? "opacity-70" : ""
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-3">
                    {isPlanExpired ? (
                      <span className="h-5 inline-flex items-center gap-1 rounded-full bg-surface-container-high border border-outline-variant/30 text-on-surface-variant font-black text-[8px] uppercase tracking-widest px-2">
                        <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>history</span>
                        Inactive
                      </span>
                    ) : (
                      <span className="h-5 inline-flex items-center gap-1 rounded-full bg-secondary/10 border border-secondary/30 text-secondary font-black text-[8px] uppercase tracking-widest px-2 shadow-sm">
                        <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>bolt</span>
                        Active Plan
                      </span>
                    )}

                    {evt.service_type && (
                      <span className="h-5 inline-flex items-center rounded-full bg-surface-container-highest border border-outline-variant/30 text-on-surface-variant font-black text-[8px] px-2 uppercase tracking-widest">
                        {evt.service_type}
                      </span>
                    )}
                  </div>

                  <h4 className="font-extrabold text-[18px] text-on-surface tracking-tight leading-snug group-hover:text-secondary transition-colors truncate">
                    {evt.title}
                  </h4>
                  {evt.description && (
                    <p className="text-xs font-medium text-on-surface-variant mt-1.5 line-clamp-2 leading-relaxed">
                      {evt.description}
                    </p>
                  )}
                </div>

                <div className="pt-3 mt-4 border-t border-outline-variant/20 flex justify-between items-center text-[11px] font-bold select-none">
                  <div className={`flex items-center gap-1.5 ${isPlanExpired ? "text-on-surface-variant/70 line-through" : "text-on-surface-variant"}`}>
                    <span className="material-symbols-outlined !text-[15px] text-primary">calendar_month</span>
                    <span>{cleanEvtDate}</span>
                  </div>
                  <span className="material-symbols-outlined text-[18px] text-outline group-hover:text-secondary group-hover:translate-x-0.5 transition-all">
                    chevron_right
                  </span>
                </div>
              </article>
            );
          })}

          {parsedFilteredEventsGrid.length === 0 && (
            <div className="col-span-full flex flex-col items-center justify-center py-12 text-center gap-3 rounded-2xl border border-dashed border-outline-variant/30 bg-surface-container-low">
              <div className="w-12 h-12 rounded-full bg-surface-container-high border border-outline-variant/30 flex items-center justify-center text-outline">
                <span className="material-symbols-outlined text-[26px]">event_busy</span>
              </div>
              <h3 className="text-[15px] text-on-surface font-bold">No events matching criteria</h3>
              <p className="text-[11px] text-on-surface-variant max-w-xs">
                Try resetting your filters or add a new event block.
              </p>
              {isAnyFilterActive && (
                <button
                  type="button"
                  onClick={handleResetAllFiltersTrigger}
                  className="mt-1 px-4 py-1.5 rounded-full bg-primary-container text-on-primary text-[10px] font-bold cursor-pointer shadow-sm active:scale-95 transition-transform border border-primary/20"
                >
                  Reset Filters
                </button>
              )}
            </div>
          )}
        </div>
      </main>

      <FloatingActionMenu
        label="Open event actions"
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
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[140000] flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={handleCloseModalRequest}
        >
          <form
            onSubmit={handleCreateEventSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-surface-container border border-outline-variant/30 rounded-[2rem] shadow-2xl w-full max-w-md p-6 relative flex flex-col space-y-4 animate-in zoom-in-95 duration-150"
          >
            <button
              type="button"
              onClick={handleCloseModalRequest}
              className="absolute top-5 right-5 w-8 h-8 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface font-bold text-xs flex items-center justify-center transition-colors border border-outline-variant/30 cursor-pointer"
            >
              ✕
            </button>
            <h3 className="text-xl font-black text-on-surface tracking-tight">Create Event Block</h3>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-on-surface-variant uppercase block tracking-wider">Event Title</label>
              <input
                type="text"
                required
                placeholder="e.g., June - week#1"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-4 py-3 text-sm font-semibold text-on-surface placeholder:text-outline outline-none focus:border-secondary transition-colors"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-on-surface-variant uppercase block tracking-wider">Type of Service Preset</label>
              <select
                value={eventServiceType}
                onChange={(e) => setEventServiceType(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-4 py-3 text-sm font-semibold text-on-surface outline-none focus:border-secondary transition-colors cursor-pointer"
              >
                {SERVICE_TYPE_PRESETS.map(preset => <option key={preset} value={preset}>{preset}</option>)}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-on-surface-variant uppercase block tracking-wider">Target Service Date</label>
              <input
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-4 py-3 text-sm font-semibold text-on-surface outline-none focus:border-secondary transition-colors"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-black text-on-surface-variant uppercase block tracking-wider">Summary Description</label>
              <textarea
                placeholder="Details text notes parameters..."
                value={eventDesc}
                onChange={(e) => setEventDesc(e.target.value)}
                className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-4 py-3 text-sm font-semibold text-on-surface placeholder:text-outline outline-none h-20 resize-none focus:border-secondary transition-colors custom-scrollbar"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full bg-primary hover:bg-primary/90 text-on-primary font-black py-3.5 rounded-xl text-xs uppercase tracking-widest shadow-md transition-all active:scale-95 disabled:opacity-50 mt-2 cursor-pointer border border-primary/20"
            >
              {isSubmitting ? "Creating..." : "Instantiate Event Block"}
            </button>
          </form>
        </div>
      )}

      {/* Unsaved Changes Warning Modal */}
      {showExitConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[150000] flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-surface-container rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center border border-outline-variant/30">
            <h3 className="text-lg font-black text-on-surface mb-2 tracking-tight">Discard changes?</h3>
            <p className="text-xs text-on-surface-variant font-medium mb-6">You have unsaved details in your event block. Are you sure you want to close and lose this data?</p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="flex-1 py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-xs rounded-xl transition-colors border border-outline-variant/30 cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={forceCloseDiscardingChanges}
                className="flex-1 py-2.5 bg-error hover:bg-error/90 text-on-error font-bold text-xs rounded-xl shadow-sm transition-colors cursor-pointer"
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