"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createMidiTransport, type MidiPortOption, type MidiTransport } from "../../lib/midi/transport";

interface MidiContextValue {
  access: MIDIAccess | null;
  devices: MidiPortOption[];
  outputs: MidiPortOption[];
  isSupported: boolean;
  error: string | null;
  isScanning: boolean;
  isNativeAndroid: boolean;
  scan: () => Promise<void>;
  scanBluetooth: () => Promise<void>;
}

const MidiContext = createContext<MidiContextValue | null>(null);

function readPorts(access: MIDIAccess) {
  return {
    inputs: [...access.inputs.values()].map((input) => ({
      id: input.id,
      name: input.name?.trim() || "MIDI input",
      state: input.state,
    })),
    outputs: [...access.outputs.values()].map((output) => ({
      id: output.id,
      name: output.name?.trim() || "MIDI output",
      state: output.state,
    })),
  };
}

export function MidiProvider({ children }: { children: React.ReactNode }) {
  const transportRef = useRef<MidiTransport | null>(null);
  const accessRef = useRef<MIDIAccess | null>(null);
  const [access, setAccess] = useState<MIDIAccess | null>(null);
  const [devices, setDevices] = useState<MidiPortOption[]>([]);
  const [outputs, setOutputs] = useState<MidiPortOption[]>([]);
  const [isSupported, setIsSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const isNativeAndroid = Boolean(
    typeof window !== "undefined" &&
    window.Capacitor?.isNativePlatform?.() &&
    window.Capacitor?.getPlatform?.() === "android",
  );

  useEffect(() => {
    transportRef.current = createMidiTransport();
    void refreshAccess();

    return () => {
      if (accessRef.current) accessRef.current.onstatechange = null;
      accessRef.current = null;
    };
  // refreshAccess is intentionally only invoked for the provider lifetime.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshPorts = useCallback((nextAccess: MIDIAccess) => {
    const ports = readPorts(nextAccess);
    setDevices(ports.inputs);
    setOutputs(ports.outputs);
  }, []);

  const refreshAccess = useCallback(async () => {
    if (!transportRef.current) return;
    setIsScanning(true);
    try {
      const nextAccess = await transportRef.current.requestAccess();
      if (!nextAccess) {
        setIsSupported(false);
        setError("Web MIDI is unavailable. Use a supported browser over HTTPS or the Android app.");
        return;
      }
      if (accessRef.current && accessRef.current !== nextAccess) accessRef.current.onstatechange = null;
      accessRef.current = nextAccess;
      setAccess(nextAccess);
      setIsSupported(true);
      setError(null);
      refreshPorts(nextAccess);
      nextAccess.onstatechange = () => refreshPorts(nextAccess);
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : "MIDI access was denied.");
    } finally {
      setIsScanning(false);
    }
  }, [refreshPorts]);

  const scanBluetooth = useCallback(async () => {
    if (!transportRef.current) return;
    try {
      await transportRef.current.scanBluetooth();
      await refreshAccess();
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : "Bluetooth MIDI scan failed.");
    }
  }, [refreshAccess]);

  const value = useMemo<MidiContextValue>(() => ({
    access,
    devices,
    outputs,
    isSupported,
    error,
    isScanning,
    isNativeAndroid,
    scan: refreshAccess,
    scanBluetooth,
  }), [access, devices, error, isNativeAndroid, isScanning, outputs, refreshAccess, scanBluetooth]);

  return <MidiContext.Provider value={value}>{children}</MidiContext.Provider>;
}

export function useMidi(): MidiContextValue {
  const context = useContext(MidiContext);
  if (!context) throw new Error("useMidi must be used within MidiProvider");
  return context;
}
