package com.romeo.app

import android.app.Activity
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var runtime: WebView
    private lateinit var content: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 32, 24, 24)
        }
        root.addView(content)
        runtime = WebView(this)
        runtime.settings.javaScriptEnabled = true
        runtime.addJavascriptInterface(Bridge(), "RomeoAndroid")
        root.addView(runtime, LinearLayout.LayoutParams(1, 1))
        setContentView(root)
        runtime.loadUrl("file:///android_asset/index.html")
    }

    inner class Bridge {
        @JavascriptInterface fun update(json: String) {
            runOnUiThread { render(JSONObject(json)) }
        }
    }

    private fun render(snapshot: JSONObject) {
        content.removeAllViews()
        content.addView(TextView(this).apply {
            text = snapshot.getString("title")
            textSize = 26f
        })
        content.addView(TextView(this).apply {
            text = snapshot.getString("label")
            textSize = 18f
        })
        val buttons = snapshot.getJSONArray("buttons")
        for (i in 0 until buttons.length()) {
            content.addView(Button(this).apply {
                text = buttons.getString(i)
                setOnClickListener { runtime.evaluateJavascript("romeoAction($i)", null) }
            })
        }
        if (!snapshot.isNull("input")) {
            val field = EditText(this).apply { hint = snapshot.getString("input") }
            content.addView(field)
            content.addView(Button(this).apply {
                text = "Submit"
                setOnClickListener {
                    runtime.evaluateJavascript("romeoInput(" + JSONObject.quote(field.text.toString()) + ")", null)
                }
            })
        }
    }

    override fun onDestroy() {
        runtime.destroy()
        super.onDestroy()
    }
}
