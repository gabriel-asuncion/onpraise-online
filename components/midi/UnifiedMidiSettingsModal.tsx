"use client";

import type { ComponentProps } from "react";
import { MidiSetupModal } from "../../app/setlists/[id]/live/components/MidiSetupModal";
import MidiMappingModal from "../../app/songs/[id]/edit/MidiMappingModal";

export type UnifiedMidiLiveProps = ComponentProps<typeof MidiSetupModal>;
export type UnifiedMidiEditProps = ComponentProps<typeof MidiMappingModal>;

type UnifiedMidiSettingsModalProps =
  | ({ mode: "live" } & UnifiedMidiLiveProps)
  | ({ mode: "edit" } & UnifiedMidiEditProps);

export function UnifiedMidiSettingsModal(props: UnifiedMidiSettingsModalProps) {
  if (props.mode === "edit") {
    const { mode: _mode, ...editProps } = props;
    return <MidiMappingModal {...editProps} />;
  }

  const { mode: _mode, ...liveProps } = props;
  return <MidiSetupModal {...liveProps} />;
}
