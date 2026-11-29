package com.transcriptor.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Capacitor 4+ requires local plugin registration before the bridge is built.
        registerPlugin(TranscriptionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
