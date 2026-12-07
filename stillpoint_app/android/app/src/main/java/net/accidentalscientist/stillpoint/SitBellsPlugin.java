package net.accidentalscientist.stillpoint;

import android.content.Intent;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The timer page's way to hand a sit's bells to Android (see web/native-bells.js).
 * start({ endAt, bells: [{ at, url, level }] }) runs SitService for the sit;
 * stop() ends it early and silences anything still to come.
 */
@CapacitorPlugin(name = "SitBells")
public class SitBellsPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        JSArray bells = call.getArray("bells");
        Long endAt = call.getLong("endAt");
        if (bells == null || endAt == null) {
            call.reject("A sit needs its bells and an end time.");
            return;
        }
        Intent intent = new Intent(getContext(), SitService.class)
            .setAction(SitService.ACTION_START)
            .putExtra(SitService.EXTRA_PLAN, call.getData().toString());
        // Begin was just tapped, so the app is in the foreground and may start it.
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SitService.class));
        call.resolve();
    }
}
