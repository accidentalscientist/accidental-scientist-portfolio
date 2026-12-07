package net.accidentalscientist.stillpoint;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;

import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SitBellsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // the volume buttons set the bells' volume, not the ringer's
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        // Android 13+ asks before an app may show notifications; the sit's
        // countdown notification is how you get back to the timer mid-sit.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
    }
}
