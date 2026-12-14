package online.onpraise.matrix;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(OnpraiseMidiPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
