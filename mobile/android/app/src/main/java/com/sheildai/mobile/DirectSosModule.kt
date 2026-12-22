package com.sheildai.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray

class DirectSosModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "DirectSosModule"

    private fun isPermissionGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(reactApplicationContext, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    @ReactMethod
    fun hasDirectPermissions(promise: Promise) {
        val result = Arguments.createMap().apply {
            putBoolean("sendSms", isPermissionGranted(Manifest.permission.SEND_SMS))
            putBoolean("callPhone", isPermissionGranted(Manifest.permission.CALL_PHONE))
        }
        promise.resolve(result)
    }

    @ReactMethod
    fun sendSilentSms(phoneNumbers: ReadableArray, message: String, promise: Promise) {
        if (!isPermissionGranted(Manifest.permission.SEND_SMS)) {
            val result = Arguments.createMap().apply {
                putInt("sentCount", 0)
                putInt("failedCount", phoneNumbers.size())
                putBoolean("permissionDenied", true)
            }
            promise.resolve(result)
            return
        }

        val smsManager: SmsManager = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                reactApplicationContext.getSystemService(SmsManager::class.java)
                    ?: @Suppress("DEPRECATION") SmsManager.getDefault()
            } else {
                @Suppress("DEPRECATION")
                SmsManager.getDefault()
            }
        } catch (e: Exception) {
            promise.reject("SMS_MANAGER_UNAVAILABLE", e.message, e)
            return
        }

        var sentCount = 0
        var failedCount = 0

        for (i in 0 until phoneNumbers.size()) {
            val raw = phoneNumbers.getString(i)?.trim().orEmpty()
            if (raw.isEmpty()) continue
            try {
                val parts = smsManager.divideMessage(message)
                if (parts.size > 1) {
                    smsManager.sendMultipartTextMessage(raw, null, parts, null, null)
                } else {
                    smsManager.sendTextMessage(raw, null, message, null, null)
                }
                sentCount++
            } catch (_: Exception) {
                failedCount++
            }
        }

        val result = Arguments.createMap().apply {
            putInt("sentCount", sentCount)
            putInt("failedCount", failedCount)
            putBoolean("permissionDenied", false)
        }
        promise.resolve(result)
    }

    @ReactMethod
    fun placeDirectCall(phoneNumber: String, promise: Promise) {
        val cleaned = phoneNumber.trim()
        if (cleaned.isEmpty()) {
            val result = Arguments.createMap().apply {
                putBoolean("started", false)
                putBoolean("permissionDenied", false)
            }
            promise.resolve(result)
            return
        }

        if (!isPermissionGranted(Manifest.permission.CALL_PHONE)) {
            val result = Arguments.createMap().apply {
                putBoolean("started", false)
                putBoolean("permissionDenied", true)
            }
            promise.resolve(result)
            return
        }

        try {
            val intent = Intent(Intent.ACTION_CALL).apply {
                data = Uri.parse("tel:$cleaned")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            val result = Arguments.createMap().apply {
                putBoolean("started", true)
                putBoolean("permissionDenied", false)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("DIRECT_CALL_FAILED", e.message, e)
        }
    }
}
