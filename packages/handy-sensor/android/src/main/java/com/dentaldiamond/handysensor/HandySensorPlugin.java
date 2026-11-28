package com.dentaldiamond.handysensor;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/** Capacitor bridge for the vendor USB sensor. No root access or desktop driver is used. */
@CapacitorPlugin(name = "HandySensor")
public class HandySensorPlugin extends Plugin {
    private static final int VENDOR_ID = 0x04b4;
    private static final int PRODUCT_ID = 0x0042;
    private static final int INTERFACE = 0;
    private static final int BULK_ENDPOINT = 0x82;
    private static final int MAX_PACKET_SIZE = 512;
    private static final int TIMEOUT_MS = 30000;
    private static final String ACTION_USB_PERMISSION =
            "com.dentaldiamond.handysensor.USB_PERMISSION";

    private final ConcurrentHashMap<String, AtomicBoolean> cancellations =
            new ConcurrentHashMap<>();
    private UsbManager manager;
    private UsbDevice device;
    private UsbDeviceConnection connection;
    private UsbInterface usbInterface;
    private UsbEndpoint bulkInEndpoint;
    private PluginCall pendingPermissionCall;
    private boolean receiverRegistered;

    private final BroadcastReceiver permissionReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (!ACTION_USB_PERMISSION.equals(intent.getAction())) return;
            PluginCall call = pendingPermissionCall;
            pendingPermissionCall = null;
            if (call == null) return;
            if (!intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                call.resolve(new JSObject().put("granted", false));
                return;
            }
            try {
                openDevice();
                call.resolve(deviceInfo().put("granted", true));
            } catch (Exception error) {
                rejectWithEvent(call, "unable to open USB device", error);
            }
        }
    };

    @Override
    public void load() {
        manager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= 33) {
            getContext().registerReceiver(permissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(permissionReceiver, filter);
        }
        receiverRegistered = true;
    }

    @Override
    protected void handleOnDestroy() {
        if (receiverRegistered) {
            try {
                getContext().unregisterReceiver(permissionReceiver);
            } catch (IllegalArgumentException ignored) {
                // The receiver was already unregistered by the host activity.
            }
            receiverRegistered = false;
        }
        closeDevice();
        super.handleOnDestroy();
    }

    private UsbDevice findDevice() {
        if (manager == null) return null;
        for (Map.Entry<String, UsbDevice> entry : manager.getDeviceList().entrySet()) {
            UsbDevice candidate = entry.getValue();
            if (candidate.getVendorId() == VENDOR_ID && candidate.getProductId() == PRODUCT_ID) {
                return candidate;
            }
        }
        return null;
    }

    private void openDevice() {
        if (device == null) device = findDevice();
        if (device == null) throw new IllegalStateException("USB device not attached");
        if (!manager.hasPermission(device)) throw new IllegalStateException("USB permission denied");
        if (connection == null) connection = manager.openDevice(device);
        if (connection == null) throw new IllegalStateException("unable to open USB connection");
        usbInterface = device.getInterface(INTERFACE);
        if (!connection.claimInterface(usbInterface, true)) {
            throw new IllegalStateException("unable to claim interface 0");
        }
        bulkInEndpoint = null;
        for (int index = 0; index < usbInterface.getEndpointCount(); index += 1) {
            UsbEndpoint endpoint = usbInterface.getEndpoint(index);
            if (endpoint.getAddress() == BULK_ENDPOINT
                    && endpoint.getDirection() == UsbConstants.USB_DIR_IN
                    && endpoint.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                bulkInEndpoint = endpoint;
                break;
            }
        }
        if (bulkInEndpoint == null) throw new IllegalStateException("bulk IN endpoint 0x82 missing");
    }

    private void ensureOpen() {
        if (connection == null || usbInterface == null || bulkInEndpoint == null) {
            throw new IllegalStateException("USB device is not connected");
        }
    }

    private JSObject deviceInfo() {
        JSObject info = new JSObject();
        info.put("vendorId", VENDOR_ID);
        info.put("productId", PRODUCT_ID);
        info.put("interface", INTERFACE);
        return info;
    }

    private void rejectWithEvent(PluginCall call, String message, Exception error) {
        JSObject detail = new JSObject().put("message", message);
        if (error != null && error.getMessage() != null) detail.put("error", error.getMessage());
        notifyListeners("error", detail);
        call.reject(message, error);
    }

    private void closeDevice() {
        if (connection != null) {
            try {
                if (usbInterface != null) connection.releaseInterface(usbInterface);
            } catch (Exception ignored) {
                // Closing below is still attempted.
            }
            try {
                connection.close();
            } catch (Exception ignored) {
                // Nothing else can be done during teardown.
            }
        }
        connection = null;
        usbInterface = null;
        bulkInEndpoint = null;
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        UsbDevice selected = findDevice();
        if (selected == null) {
            call.reject("USB device not attached");
            return;
        }
        device = selected;
        if (manager.hasPermission(selected)) {
            try {
                openDevice();
                call.resolve(deviceInfo().put("granted", true));
            } catch (Exception error) {
                rejectWithEvent(call, "unable to open USB device", error);
            }
            return;
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent intent = PendingIntent.getBroadcast(
                getContext(), 0, new Intent(ACTION_USB_PERMISSION), flags);
        pendingPermissionCall = call;
        manager.requestPermission(selected, intent);
    }

    @PluginMethod
    public void vendorOut(PluginCall call) {
        try {
            ensureOpen();
            int bmRequestType = call.getInt("bmRequestType", 0x40);
            int bRequest = call.getInt("bRequest");
            int wIndex = call.getInt("wIndex", 0);
            byte[] data = Base64.decode(call.getString("dataBase64", ""), Base64.DEFAULT);
            int written = connection.controlTransfer(bmRequestType, bRequest, 0, wIndex,
                    data, data.length, TIMEOUT_MS);
            if (written != data.length) {
                throw new IllegalStateException("control transfer out wrote " + written
                        + " of " + data.length + " bytes");
            }
            call.resolve();
        } catch (Exception error) {
            rejectWithEvent(call, "vendor control out failed", error);
        }
    }

    @PluginMethod
    public void vendorIn(PluginCall call) {
        try {
            ensureOpen();
            int bmRequestType = call.getInt("bmRequestType", 0xc0);
            int bRequest = call.getInt("bRequest");
            int wIndex = call.getInt("wIndex", 0);
            int length = call.getInt("length", 1);
            byte[] buffer = new byte[length];
            int read = connection.controlTransfer(bmRequestType, bRequest, 0, wIndex,
                    buffer, length, TIMEOUT_MS);
            if (read < 0) throw new IllegalStateException("vendor control in failed");
            JSObject result = new JSObject();
            result.put("dataBase64", Base64.encodeToString(Arrays.copyOf(buffer, read), Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception error) {
            rejectWithEvent(call, "vendor control in failed", error);
        }
    }

    @PluginMethod
    public void bulkIn(PluginCall call) {
        String operationId = call.getString("operationId", "default");
        AtomicBoolean cancelled = new AtomicBoolean(false);
        cancellations.put(operationId, cancelled);
        try {
            ensureOpen();
            int byteCount = call.getInt("byteCount");
            if (byteCount < 1) throw new IllegalArgumentException("byteCount must be positive");
            byte[] payload = new byte[byteCount];
            int total = 0;
            while (total < byteCount) {
                if (cancelled.get()) throw new InterruptedException("operation cancelled");
                int wanted = Math.min(MAX_PACKET_SIZE, byteCount - total);
                byte[] chunk = new byte[wanted];
                int read = connection.bulkTransfer(bulkInEndpoint, chunk, wanted, TIMEOUT_MS);
                if (read < 0 || read > wanted) {
                    throw new IllegalStateException("bulk transfer failed at byte " + total);
                }
                if (read == 0) throw new IllegalStateException("bulk transfer ended early");
                System.arraycopy(chunk, 0, payload, total, read);
                total += read;
                JSObject progress = new JSObject();
                progress.put("bytesRead", total);
                progress.put("total", byteCount);
                notifyListeners("progress", progress);
            }
            JSObject result = new JSObject();
            result.put("dataBase64", Base64.encodeToString(Arrays.copyOf(payload, total), Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception error) {
            rejectWithEvent(call, error instanceof InterruptedException
                    ? "operation cancelled" : "bulk transfer failed", error);
        } finally {
            cancellations.remove(operationId);
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String operationId = call.getString("operationId", "default");
        AtomicBoolean flag = cancellations.get(operationId);
        if (flag != null) flag.set(true);
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeDevice();
        call.resolve();
    }
}
