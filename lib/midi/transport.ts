export interface MidiPortOption {
  id: string;
  name: string;
  state: string;
  transport?: "usb" | "bluetooth" | "web";
}

export interface MidiTransportState {
  inputs: MidiPortOption[];
  outputs: MidiPortOption[];
}

export interface MidiTransport {
  readonly kind: "web" | "android";
  requestAccess(): Promise<MIDIAccess | null>;
  scanBluetooth(): Promise<void>;
}

type MidiNavigator = Navigator & {
  requestMIDIAccess?: (options?: MIDIOptions) => Promise<MIDIAccess>;
};

export class WebMidiTransport implements MidiTransport {
  readonly kind = "web" as const;

  async requestAccess(): Promise<MIDIAccess | null> {
    const request = (navigator as MidiNavigator).requestMIDIAccess;
    return request ? request({ sysex: false }) : null;
  }

  async scanBluetooth(): Promise<void> {
    throw new Error("Bluetooth MIDI scanning is only available in the Android app.");
  }
}

interface NativeMidiDevice {
  id: string;
  name: string;
  state: string;
  transport: "usb" | "bluetooth";
  hasInput: boolean;
  hasOutput: boolean;
}

interface NativeMidiEvent {
  deviceId: string;
  data: number[];
}

interface NativeMidiPlugin {
  getDevices(): Promise<{ devices: NativeMidiDevice[] }>;
  scanBluetooth(): Promise<{ devices: NativeMidiDevice[] }>;
  send(options: { deviceId: string; data: number[] }): Promise<void>;
  addListener(
    eventName: "midiMessage",
    listener: (event: NativeMidiEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const NativeMidi = registerPlugin<NativeMidiPlugin>("OnpraiseMidi");

export class AndroidMidiTransport implements MidiTransport {
  readonly kind = "android" as const;
  private access: MIDIAccess | null = null;
  private listenerStarted = false;

  async requestAccess(): Promise<MIDIAccess | null> {
    const { devices } = await NativeMidi.getDevices();
    if (!this.access) this.access = this.createAccess(devices);
    else this.updateAccess(this.access, devices);
    return this.access;
  }

  async scanBluetooth(): Promise<void> {
    await NativeMidi.scanBluetooth();
  }

  private createAccess(devices: NativeMidiDevice[]): MIDIAccess {
    const inputPorts = devices.filter((device) => device.hasInput).map((device) =>
      this.createPort(device, "input"),
    );
    const outputPorts = devices.filter((device) => device.hasOutput).map((device) =>
      this.createPort(device, "output"),
    );
    const access = {
      sysexEnabled: false,
      inputs: new Map(inputPorts.map((port) => [port.id, port])),
      outputs: new Map(outputPorts.map((port) => [port.id, port])),
      onstatechange: null,
    } as unknown as MIDIAccess;

    if (!this.listenerStarted) {
      this.listenerStarted = true;
      void NativeMidi.addListener("midiMessage", ({ deviceId, data }) => {
        const input = this.access?.inputs.get(deviceId);
        if (!input?.onmidimessage) return;
        input.onmidimessage({ data: Uint8Array.from(data) } as MIDIMessageEvent);
      });
    }
    return access;
  }

  private updateAccess(access: MIDIAccess, devices: NativeMidiDevice[]): void {
    const inputs = access.inputs as MIDIInputMap & Map<string, MIDIInput>;
    const outputs = access.outputs as MIDIOutputMap & Map<string, MIDIOutput>;
    inputs.clear();
    outputs.clear();
    for (const device of devices) {
      if (device.hasInput) inputs.set(device.id, this.createPort(device, "input"));
      if (device.hasOutput) outputs.set(device.id, this.createPort(device, "output"));
    }
    access.onstatechange?.(new Event("statechange") as MIDIConnectionEvent);
  }

  private createPort(device: NativeMidiDevice, type: "input" | "output"): MIDIInput & MIDIOutput {
    const port = {
      id: device.id,
      manufacturer: "Android MIDI",
      name: device.name,
      version: "1",
      type,
      state: device.state,
      connection: "open",
      onstatechange: null,
      open: async () => port,
      close: async () => port,
      onmidimessage: null,
      send: type === "output"
        ? (data: number[] | Uint8Array) => void NativeMidi.send({ deviceId: device.id, data: Array.from(data) })
        : undefined,
      clear: () => {},
    };
    return port as unknown as MIDIInput & MIDIOutput;
  }
}

export function createMidiTransport(): MidiTransport {
  if (
    typeof window !== "undefined" &&
    window.Capacitor?.isNativePlatform?.() &&
    window.Capacitor?.getPlatform?.() === "android"
  ) {
    return new AndroidMidiTransport();
  }
  return new WebMidiTransport();
}
import { registerPlugin } from "@capacitor/core";

