package com.sheildai.mobile

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

class DirectSosModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "DirectSosModule"

    private fun isPermissionGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(reactApplicationContext, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun smsResultCodeToName(code: Int): String = when (code) {
        Activity.RESULT_OK -> "OK"
        SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "RESULT_ERROR_GENERIC_FAILURE"
        SmsManager.RESULT_ERROR_RADIO_OFF -> "RESULT_ERROR_RADIO_OFF"
        SmsManager.RESULT_ERROR_NULL_PDU -> "RESULT_ERROR_NULL_PDU"
        SmsManager.RESULT_ERROR_NO_SERVICE -> "RESULT_ERROR_NO_SERVICE"
        SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "RESULT_ERROR_LIMIT_EXCEEDED"
        SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED -> "RESULT_ERROR_SHORT_CODE_NOT_ALLOWED"
        SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED -> "RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED"
        else -> "RESULT_CODE_$code"
    }

    private fun resolveSmsManager(): Triple<SmsManager, Int, String> {
        val invalidSubId = SubscriptionManager.INVALID_SUBSCRIPTION_ID
        val defaultSubId = try {
            SubscriptionManager.getDefaultSmsSubscriptionId()
        } catch (_: Exception) {
            invalidSubId
        }

        if (defaultSubId != invalidSubId && defaultSubId > 0) {
            return try {
                val manager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    reactApplicationContext.getSystemService(SmsManager::class.java)
                        ?.createForSubscriptionId(defaultSubId)
                        ?: @Suppress("DEPRECATION") SmsManager.getSmsManagerForSubscriptionId(defaultSubId)
                } else {
                    @Suppress("DEPRECATION")
                    SmsManager.getSmsManagerForSubscriptionId(defaultSubId)
                }
                Triple(manager, defaultSubId, "default_sms_subscription")
            } catch (_: Exception) {
                val fallback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    reactApplicationContext.getSystemService(SmsManager::class.java)
                        ?: @Suppress("DEPRECATION") SmsManager.getDefault()
                } else {
                    @Suppress("DEPRECATION") SmsManager.getDefault()
                }
                Triple(fallback, invalidSubId, "system_default")
            }
        }

        val fallback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            reactApplicationContext.getSystemService(SmsManager::class.java)
                ?: @Suppress("DEPRECATION") SmsManager.getDefault()
        } else {
            @Suppress("DEPRECATION") SmsManager.getDefault()
        }
        return Triple(fallback, invalidSubId, "system_default")
    }

    private fun readInstallSourceInfo(): Triple<String, String, Boolean> {
        val installerPkg = try {
            val pm = reactApplicationContext.packageManager
            val pkg = reactApplicationContext.packageName
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val info = pm.getInstallSourceInfo(pkg)
                info.installingPackageName ?: info.initiatingPackageName ?: ""
            } else {
                @Suppress("DEPRECATION")
                pm.getInstallerPackageName(pkg) ?: ""
            }
        } catch (_: Exception) {
            ""
        }
        return when {
            installerPkg == "com.android.vending" -> Triple(installerPkg, "play_store", false)
            installerPkg.isNotEmpty() -> Triple(installerPkg, "sideload_installer", true)
            else -> Triple("", "sideload_unknown", true)
        }
    }

    private fun areNotificationsEnabledCompat(): Boolean {
        return try {
            NotificationManagerCompat.from(reactApplicationContext).areNotificationsEnabled()
        } catch (_: Exception) {
            true
        }
    }

    private fun isPostNotificationsGranted(): Boolean {
        return if (Build.VERSION.SDK_INT >= 33) {
            isPermissionGranted("android.permission.POST_NOTIFICATIONS")
        } else {
            areNotificationsEnabledCompat()
        }
    }

    @ReactMethod
    fun hasDirectPermissions(promise: Promise) {
        val defaultSubId = try {
            SubscriptionManager.getDefaultSmsSubscriptionId()
        } catch (_: Exception) {
            SubscriptionManager.INVALID_SUBSCRIPTION_ID
        }
        val (installerPkg, installSource, isSideloaded) = readInstallSourceInfo()
        val result = Arguments.createMap().apply {
            putBoolean("sendSms", isPermissionGranted(Manifest.permission.SEND_SMS))
            putBoolean("callPhone", isPermissionGranted(Manifest.permission.CALL_PHONE))
            putBoolean("notificationsEnabled", areNotificationsEnabledCompat())
            putBoolean("postNotificationsGranted", isPostNotificationsGranted())
            putInt("defaultSmsSubscriptionId", defaultSubId)
            putString("installerPackage", installerPkg)
            putString("installSource", installSource)
            putBoolean("isSideloaded", isSideloaded)
            putInt("androidApiLevel", Build.VERSION.SDK_INT)
        }
        promise.resolve(result)
    }

    @ReactMethod
    fun getInstallAndPermissionState(promise: Promise) {
        hasDirectPermissions(promise)
    }

    @ReactMethod
    fun openAppInfoSettings(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", reactApplicationContext.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("OPEN_APP_INFO_FAILED", e.message ?: "Unable to open App Info settings", e)
        }
    }

    @ReactMethod
    fun openNotificationSettings(promise: Promise) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, reactApplicationContext.packageName)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", reactApplicationContext.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(true)
        } catch (_: Exception) {
            openAppInfoSettings(promise)
        }
    }

    private data class RecipientTrack(
        val recipient: String,
        val partCount: Int,
        var sentParts: Int = 0,
        var failedParts: Int = 0,
        var lastResultCode: Int = Int.MIN_VALUE,
        var lastErrorCode: Int = -1,
        var lastErrorMessage: String = "",
        var deliveryStatus: String = "pending"
    )

    @ReactMethod
    fun sendSilentSms(phoneNumbers: ReadableArray, message: String, promise: Promise) {
        val targets = mutableListOf<String>()
        for (i in 0 until phoneNumbers.size()) {
            val raw = phoneNumbers.getString(i)?.trim().orEmpty()
            if (raw.isNotEmpty()) targets.add(raw)
        }

        if (!isPermissionGranted(Manifest.permission.SEND_SMS)) {
            val recipientArray = Arguments.createArray()
            for (phone in targets) {
                recipientArray.pushMap(Arguments.createMap().apply {
                    putString("recipient", phone)
                    putString("status", "failed")
                    putInt("resultCode", -1)
                    putInt("errorCode", -1)
                    putString("errorMessage", "SEND_SMS permission denied")
                    putInt("partCount", 0)
                    putInt("sentParts", 0)
                    putInt("failedParts", 0)
                    putString("deliveryStatus", "not_sent")
                })
            }
            val result = Arguments.createMap().apply {
                putInt("sentCount", 0)
                putInt("failedCount", targets.size)
                putBoolean("permissionDenied", true)
                putBoolean("deliverySupported", true)
                putInt("subscriptionId", SubscriptionManager.INVALID_SUBSCRIPTION_ID)
                putString("subscriptionSource", "none")
                putString("errorMessage", "SEND_SMS permission is not granted")
                putArray("recipients", recipientArray)
            }
            promise.resolve(result)
            return
        }

        if (targets.isEmpty()) {
            promise.resolve(Arguments.createMap().apply {
                putInt("sentCount", 0)
                putInt("failedCount", 0)
                putBoolean("permissionDenied", false)
                putBoolean("deliverySupported", true)
                putInt("subscriptionId", SubscriptionManager.INVALID_SUBSCRIPTION_ID)
                putString("subscriptionSource", "none")
                putString("errorMessage", "No recipient phone numbers provided")
                putArray("recipients", Arguments.createArray())
            })
            return
        }

        val (smsManager, subscriptionId, subscriptionSource) = try {
            resolveSmsManager()
        } catch (e: Exception) {
            promise.reject("SMS_MANAGER_UNAVAILABLE", e.message ?: "SmsManager unavailable", e)
            return
        }

        val batchId = UUID.randomUUID().toString()
        val sentAction = "${reactApplicationContext.packageName}.DIRECT_SOS_SMS_SENT.$batchId"
        val deliveredAction = "${reactApplicationContext.packageName}.DIRECT_SOS_SMS_DELIVERED.$batchId"

        val tracks = mutableListOf<RecipientTrack>()
        val tracksByIndex = mutableMapOf<Int, RecipientTrack>()
        var totalExpectedSentEvents = 0

        for ((idx, phone) in targets.withIndex()) {
            val parts = smsManager.divideMessage(message)
            val partCount = if (parts.size > 0) parts.size else 1
            val track = RecipientTrack(recipient = phone, partCount = partCount)
            tracks.add(track)
            tracksByIndex[idx] = track
            totalExpectedSentEvents += partCount
        }

        var receivedSentEvents = 0
        val finished = AtomicBoolean(false)
        val mainHandler = Handler(Looper.getMainLooper())
        var sentReceiver: BroadcastReceiver? = null
        var deliveryReceiver: BroadcastReceiver? = null

        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0

        fun finishBatch(timedOut: Boolean) {
            if (!finished.compareAndSet(false, true)) return
            mainHandler.removeCallbacksAndMessages(null)
            try {
                if (sentReceiver != null) {
                    reactApplicationContext.unregisterReceiver(sentReceiver)
                }
            } catch (_: Exception) {
            }
            try {
                if (deliveryReceiver != null) {
                    reactApplicationContext.unregisterReceiver(deliveryReceiver)
                }
            } catch (_: Exception) {
            }

            var sentCount = 0
            var failedCount = 0
            val recipientArray = Arguments.createArray()

            for (track in tracks) {
                val allPartsSent = track.partCount > 0 && track.sentParts == track.partCount && track.failedParts == 0
                val statusStr = when {
                    allPartsSent -> "sent"
                    track.failedParts > 0 -> "failed"
                    timedOut -> "timeout"
                    else -> "failed"
                }
                if (statusStr == "sent") sentCount++ else failedCount++

                val errMsg = when {
                    statusStr == "sent" -> ""
                    track.lastErrorMessage.isNotEmpty() -> track.lastErrorMessage
                    statusStr == "timeout" -> "Timed out waiting for carrier sent broadcast"
                    else -> "Failed to confirm SMS send"
                }

                recipientArray.pushMap(Arguments.createMap().apply {
                    putString("recipient", track.recipient)
                    putString("status", statusStr)
                    putInt("resultCode", if (track.lastResultCode == Int.MIN_VALUE) -999 else track.lastResultCode)
                    putInt("errorCode", track.lastErrorCode)
                    putString("errorMessage", errMsg)
                    putInt("partCount", track.partCount)
                    putInt("sentParts", track.sentParts)
                    putInt("failedParts", track.failedParts)
                    putString("deliveryStatus", track.deliveryStatus)
                })
            }

            val summary = Arguments.createMap().apply {
                putInt("sentCount", sentCount)
                putInt("failedCount", failedCount)
                putBoolean("permissionDenied", false)
                putBoolean("deliverySupported", true)
                putInt("subscriptionId", subscriptionId)
                putString("subscriptionSource", subscriptionSource)
                putBoolean("timedOut", timedOut)
                putArray("recipients", recipientArray)
            }
            promise.resolve(summary)
        }

        sentReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val idx = intent?.getIntExtra("recipientIndex", -1) ?: -1
                val track = tracksByIndex[idx] ?: return
                val code = resultCode
                val errCode = intent?.getIntExtra("errorCode", -1) ?: -1
                track.lastResultCode = code
                track.lastErrorCode = errCode

                if (code == Activity.RESULT_OK) {
                    track.sentParts++
                } else {
                    track.failedParts++
                    track.lastErrorMessage = smsResultCodeToName(code)
                    track.deliveryStatus = "failed"
                }

                receivedSentEvents++
                if (receivedSentEvents >= totalExpectedSentEvents) {
                    finishBatch(false)
                }
            }
        }

        deliveryReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val idx = intent?.getIntExtra("recipientIndex", -1) ?: -1
                val track = tracksByIndex[idx] ?: return
                track.deliveryStatus = if (resultCode == Activity.RESULT_OK) "delivered" else "delivery_failed"
            }
        }

        try {
            ContextCompat.registerReceiver(
                reactApplicationContext,
                sentReceiver,
                IntentFilter(sentAction),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            ContextCompat.registerReceiver(
                reactApplicationContext,
                deliveryReceiver,
                IntentFilter(deliveredAction),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
        } catch (e: Exception) {
            promise.reject("SMS_RECEIVER_FAILED", e.message ?: "Failed registering SMS result receiver", e)
            return
        }

        // Guard against carrier/emulator never emitting sent broadcast
        mainHandler.postDelayed({ finishBatch(true) }, 15000L)

        for ((idx, phone) in targets.withIndex()) {
            val track = tracksByIndex[idx] ?: continue
            val parts = smsManager.divideMessage(message)
            val partCount = if (parts.size > 0) parts.size else 1

            try {
                if (partCount > 1) {
                    val sentIntents = ArrayList<PendingIntent>()
                    val deliveryIntents = ArrayList<PendingIntent>()
                    for (p in 0 until partCount) {
                        val sIntent = Intent(sentAction).apply {
                            setPackage(reactApplicationContext.packageName)
                            putExtra("recipientIndex", idx)
                            putExtra("partIndex", p)
                        }
                        val dIntent = Intent(deliveredAction).apply {
                            setPackage(reactApplicationContext.packageName)
                            putExtra("recipientIndex", idx)
                            putExtra("partIndex", p)
                        }
                        sentIntents.add(PendingIntent.getBroadcast(reactApplicationContext, idx * 100 + p, sIntent, pendingFlags))
                        deliveryIntents.add(PendingIntent.getBroadcast(reactApplicationContext, idx * 100 + p, dIntent, pendingFlags))
                    }
                    smsManager.sendMultipartTextMessage(phone, null, parts, sentIntents, deliveryIntents)
                } else {
                    val sIntent = Intent(sentAction).apply {
                        setPackage(reactApplicationContext.packageName)
                        putExtra("recipientIndex", idx)
                        putExtra("partIndex", 0)
                    }
                    val dIntent = Intent(deliveredAction).apply {
                        setPackage(reactApplicationContext.packageName)
                        putExtra("recipientIndex", idx)
                        putExtra("partIndex", 0)
                    }
                    val sentPI = PendingIntent.getBroadcast(reactApplicationContext, idx * 100, sIntent, pendingFlags)
                    val deliveryPI = PendingIntent.getBroadcast(reactApplicationContext, idx * 100, dIntent, pendingFlags)
                    smsManager.sendTextMessage(phone, null, message, sentPI, deliveryPI)
                }
            } catch (e: Exception) {
                track.failedParts = partCount
                track.lastResultCode = -2
                track.lastErrorMessage = "${e.javaClass.simpleName}: ${e.message ?: "send failed"}"
                track.deliveryStatus = "failed"
                receivedSentEvents += partCount
                if (receivedSentEvents >= totalExpectedSentEvents) {
                    finishBatch(false)
                }
            }
        }
    }

    @ReactMethod
    fun placeDirectCall(phoneNumber: String, promise: Promise) {
        val cleaned = phoneNumber.trim()
        if (cleaned.isEmpty()) {
            promise.resolve(Arguments.createMap().apply {
                putBoolean("started", false)
                putBoolean("permissionDenied", false)
                putString("errorMessage", "Phone number is empty")
            })
            return
        }

        if (!isPermissionGranted(Manifest.permission.CALL_PHONE)) {
            promise.resolve(Arguments.createMap().apply {
                putBoolean("started", false)
                putBoolean("permissionDenied", true)
                putString("errorMessage", "CALL_PHONE permission is not granted")
            })
            return
        }

        try {
            val intent = Intent(Intent.ACTION_CALL).apply {
                data = Uri.parse("tel:$cleaned")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(intent)
            promise.resolve(Arguments.createMap().apply {
                putBoolean("started", true)
                putBoolean("permissionDenied", false)
                putString("subscriptionSource", "android_default_voice_sim")
                putString("errorMessage", "")
            })
        } catch (e: Exception) {
            promise.resolve(Arguments.createMap().apply {
                putBoolean("started", false)
                putBoolean("permissionDenied", e is SecurityException)
                putString("errorMessage", "${e.javaClass.simpleName}: ${e.message ?: "Unable to start call"}")
            })
        }
    }
}
