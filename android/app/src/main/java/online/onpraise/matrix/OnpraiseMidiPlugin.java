package online.onpraise.matrix;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiDeviceStatus;
import android.media.midi.MidiManager;
import android.media.midi.MidiReceiver;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.Base64;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@CapacitorPlugin(
    name = "OnpraiseMidi",
    permissions = {
        @Permission(strings = {
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.BLUETOOTH_CONNECT
        }, alias = "bluetoothMidi"),
        @Permission(strings = {
            Manifest.permission.ACCESS_FINE_LOCATION
        }, alias = "legacyBluetoothMidi")
    }
)
public class OnpraiseMidiPlugin extends Plugin {
    private static final UUID BLE_MIDI_SERVICE =
        UUID.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700");
    private static final long SCAN_TIMEOUT_MS = 12_000;

    private final Map<String, MidiDevice> devices = new LinkedHashMap<>();
    private final Map<String, MidiReceiver> inputs = new LinkedHashMap<>();
    private final Map<String, String> deviceNames = new LinkedHashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        super.load();
        openAvailableDevices();
    }

    @PluginMethod
    public void getDevices(PluginCall call) {
        openAvailableDevices();
        call.resolve(new JSObject().put("devices", deviceArray()));
    }

    @PluginMethod
    public void scanBluetooth(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S &&
            getPermissionState("legacyBluetoothMidi") != PermissionState.GRANTED) {
            bridge.saveCall(call);
            requestPermissionForAlias("legacyBluetoothMidi", call, "legacyBluetoothMidiPermissionCallback");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            (getPermissionState("bluetoothMidi") != PermissionState.GRANTED)) {
            bridge.saveCall(call);
            requestPermissionForAlias("bluetoothMidi", call, "bluetoothMidiPermissionCallback");
            return;
        }
        performBluetoothScan(call);
    }

    @PermissionCallback
    private void legacyBluetoothMidiPermissionCallback(PluginCall call) {
        if (getPermissionState("legacyBluetoothMidi") == PermissionState.GRANTED) {
            performBluetoothScan(call);
        } else {
            call.reject("Location permission is required to discover older Bluetooth MIDI devices.");
        }
    }

    @PermissionCallback
    private void bluetoothMidiPermissionCallback(PluginCall call) {
        if (getPermissionState("bluetoothMidi") == PermissionState.GRANTED) {
            performBluetoothScan(call);
        } else {
            call.reject("Bluetooth MIDI permission was denied.");
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        String deviceId = call.getString("deviceId");
        JSArray data = call.getArray("data");
        MidiReceiver receiver = inputs.get(deviceId);
        if (deviceId == null || data == null || receiver == null) {
            call.reject("The selected MIDI output is not connected.");
            return;
        }
        try {
            byte[] bytes = new byte[data.length()];
            for (int index = 0; index < bytes.length; index++) {
                bytes[index] = (byte) data.getInt(index);
            }
            receiver.send(bytes, 0, bytes.length);
            call.resolve();
        } catch (Exception exception) {
            call.reject("Could not send MIDI data.", exception);
        }
    }

    private void performBluetoothScan(PluginCall call) {
        BluetoothManager bluetoothManager =
            (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bluetoothManager == null ? null : bluetoothManager.getAdapter();
        BluetoothLeScanner scanner = adapter == null ? null : adapter.getBluetoothLeScanner();
        if (scanner == null || !adapter.isEnabled()) {
            call.reject("Turn on Bluetooth to scan for MIDI controllers.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Bluetooth scan permission is required.");
            return;
        }

        ScanFilter filter = new ScanFilter.Builder()
            .setServiceUuid(new ParcelUuid(BLE_MIDI_SERVICE))
            .build();
        ScanSettings settings = new ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build();
        ScanCallback callback = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                BluetoothDevice bluetoothDevice = result.getDevice();
                if (bluetoothDevice == null) return;
                String name = bluetoothDevice.getName();
                deviceNames.put(bluetoothDevice.getAddress(), name == null ? "Bluetooth MIDI" : name);
                openBluetoothDevice(bluetoothDevice);
            }

            @Override
            public void onScanFailed(int errorCode) {
                call.reject("Bluetooth MIDI scan failed (" + errorCode + ").");
            }
        };
        scanner.startScan(List.of(filter), settings, callback);
        handler.postDelayed(() -> {
            scanner.stopScan(callback);
            openAvailableDevices();
            if (!call.isReleased()) call.resolve(new JSObject().put("devices", deviceArray()));
        }, SCAN_TIMEOUT_MS);
    }

    private void openAvailableDevices() {
        MidiManager midiManager = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
        if (midiManager == null) return;
        for (MidiDeviceInfo info : midiManager.getDevices()) {
            if (!devices.containsKey(infoId(info))) openMidiDevice(midiManager, info);
        }
    }

    private void openMidiDevice(MidiManager manager, MidiDeviceInfo info) {
        manager.openDevice(info, device -> {
            if (device == null) return;
            registerMidiDevice(infoId(info), displayName(info), device, info);
        }, handler);
    }

    private void openBluetoothDevice(BluetoothDevice bluetoothDevice) {
        MidiManager manager = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
        if (manager == null || devices.containsKey(bluetoothDevice.getAddress())) return;
        manager.openBluetoothDevice(
            bluetoothDevice,
            device -> {
                if (device == null) return;
                registerMidiDevice(
                    bluetoothDevice.getAddress(),
                    deviceNames.getOrDefault(bluetoothDevice.getAddress(), "Bluetooth MIDI"),
                    device,
                    device.getInfo()
                );
            },
            handler
        );
    }

    private void registerMidiDevice(
        String id,
        String name,
        MidiDevice device,
        MidiDeviceInfo info
    ) {
        devices.put(id, device);
        deviceNames.put(id, name);
        MidiDeviceInfo.PortInfo[] ports = info.getPorts();
        for (MidiDeviceInfo.PortInfo port : ports) {
            if (port.getType() == MidiDeviceInfo.PortInfo.TYPE_INPUT) {
                inputs.put(id, device.openInputPort(port.getPortNumber()));
            } else if (port.getType() == MidiDeviceInfo.PortInfo.TYPE_OUTPUT) {
                device.openOutputPort(port.getPortNumber()).connect(new MidiReceiver() {
                    @Override
                    public void onSend(byte[] message, int offset, int count, long timestamp)
                        throws IOException {
                        byte[] bytes = new byte[count];
                        System.arraycopy(message, offset, bytes, 0, count);
                        JSArray data = new JSArray();
                        for (byte value : bytes) data.put(Byte.toUnsignedInt(value));
                        notifyListeners("midiMessage", new JSObject()
                            .put("deviceId", id)
                            .put("data", data));
                    }
                });
            }
        }
    }

    private JSArray deviceArray() {
        JSArray result = new JSArray();
        MidiManager manager = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
        for (MidiDeviceInfo info : manager == null ? new MidiDeviceInfo[0] : manager.getDevices()) {
            String id = infoId(info);
            boolean hasInput = false;
            boolean hasOutput = false;
            for (MidiDeviceInfo.PortInfo port : info.getPorts()) {
                if (port.getType() == MidiDeviceInfo.PortInfo.TYPE_INPUT) hasInput = true;
                if (port.getType() == MidiDeviceInfo.PortInfo.TYPE_OUTPUT) hasOutput = true;
            }
            result.put(new JSObject()
                .put("id", id)
                .put("name", displayName(info))
                .put("state", devices.containsKey(id) ? "connected" : "disconnected")
                .put("transport", "usb")
                .put("hasInput", hasOutput)
                .put("hasOutput", hasInput));
        }
        for (Map.Entry<String, MidiDevice> entry : devices.entrySet()) {
            if (entry.getKey().contains(":")) {
                MidiDeviceInfo info = entry.getValue().getInfo();
                result.put(new JSObject()
                    .put("id", entry.getKey())
                    .put("name", deviceNames.getOrDefault(entry.getKey(), "Bluetooth MIDI"))
                    .put("state", "connected")
                    .put("transport", "bluetooth")
                    .put("hasInput", hasPort(info, MidiDeviceInfo.PortInfo.TYPE_OUTPUT))
                    .put("hasOutput", hasPort(info, MidiDeviceInfo.PortInfo.TYPE_INPUT)));
            }
        }
        return result;
    }

    private static boolean hasPort(MidiDeviceInfo info, int type) {
        for (MidiDeviceInfo.PortInfo port : info.getPorts()) {
            if (port.getType() == type) return true;
        }
        return false;
    }

    private static String infoId(MidiDeviceInfo info) {
        return "midi-" + info.getId();
    }

    private static String displayName(MidiDeviceInfo info) {
        CharSequence name = info.getProperties().getCharSequence(MidiDeviceInfo.PROPERTY_NAME);
        return name == null ? "Android MIDI" : name.toString();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        for (MidiDevice device : devices.values()) {
            try {
                device.close();
            } catch (IOException ignored) {
            }
        }
        devices.clear();
        inputs.clear();
    }
}
