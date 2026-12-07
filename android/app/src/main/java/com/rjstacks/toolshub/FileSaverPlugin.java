
package com.rjstacks.toolshub;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.activity.result.ActivityResult;

import java.io.OutputStream;

@CapacitorPlugin(name = "FileSaverPlugin")
public class FileSaverPlugin extends Plugin {

    private OutputStream outputStream;
    private long bytesWritten = 0;

    @PluginMethod
    public void chooseDestination(PluginCall call) {
        closeOutput();

        String fileName = call.getString("fileName");
        String mimeType = call.getString(
            "mimeType",
            "application/octet-stream"
        );

        if (fileName == null || fileName.trim().isEmpty()) {
            call.reject("File name is missing.");
            return;
        }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, fileName);

        startActivityForResult(
            call,
            intent,
            "handleDestination"
        );
    }

    @ActivityCallback
    private void handleDestination(
        PluginCall call,
        ActivityResult result
    ) {

        if (result.getResultCode() != Activity.RESULT_OK) {
            JSObject response = new JSObject();
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }

        try {
            Intent data = result.getData();
            Uri uri = data != null ? data.getData() : null;

            if (uri == null) {
                call.reject("No destination selected.");
                return;
            }

            try {
                outputStream = getContext()
                    .getContentResolver()
                    .openOutputStream(uri, "wt");
            } catch (Exception ignored) {
                outputStream = getContext()
                    .getContentResolver()
                    .openOutputStream(uri);
            }

            if (outputStream == null) {
                throw new Exception("Cannot open selected destination.");
            }

            bytesWritten = 0;

            JSObject response = new JSObject();
            response.put("cancelled", false);
            response.put("uri", uri.toString());

            call.resolve(response);

        } catch (Exception e) {
            closeOutput();
            call.reject("Unable to open destination: " + e.getMessage());
        }
    }

    @PluginMethod
    public void writeChunk(PluginCall call) {

        try {
            if (outputStream == null) {
                call.reject("No file is currently open.");
                return;
            }

            String data = call.getString("data");

            if (data == null) {
                call.reject("Chunk data is missing.");
                return;
            }

            byte[] chunk = Base64.decode(data, Base64.DEFAULT);

            outputStream.write(chunk);
            bytesWritten += chunk.length;

            JSObject response = new JSObject();
            response.put("written", chunk.length);
            response.put("total", bytesWritten);

            call.resolve(response);

        } catch (Exception e) {
            call.reject("Chunk writing failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void finishSave(PluginCall call) {

        try {
            if (outputStream == null) {
                call.reject("No file is open.");
                return;
            }

            outputStream.flush();
            outputStream.close();
            outputStream = null;

            JSObject response = new JSObject();
            response.put("size", bytesWritten);

            call.resolve(response);

        } catch (Exception e) {
            closeOutput();
            call.reject("Final save failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void abortSave(PluginCall call) {
        closeOutput();
        call.resolve();
    }

    private void closeOutput() {
        try {
            if (outputStream != null) {
                outputStream.close();
            }
        } catch (Exception ignored) {
        }

        outputStream = null;
        bytesWritten = 0;
    }
}
