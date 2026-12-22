package dev.pryv.network

import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File
import java.security.KeyStore
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.ConnectionSpec
import okhttp3.TlsVersion
import org.conscrypt.Conscrypt

/** Configure the React Native fetch/XHR client before the React host is initialized. */
object PryvHybridTls {
  fun install(context: Context) {
    // Earlier versions kept responses here: answers and personal data, unencrypted.
    File(context.cacheDir, "http-cache").deleteRecursively()
    val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    trust.init(null as KeyStore?)
    val trustManager = trust.trustManagers.filterIsInstance<X509TrustManager>().single()
    val tls = SSLContext.getInstance("TLS", Conscrypt.newProvider())
    tls.init(null, arrayOf(trustManager), null)
    val sockets = tls.socketFactory
    Conscrypt.setNamedGroups(sockets, arrayOf("X25519MLKEM768"))
    val strict = ConnectionSpec.Builder(ConnectionSpec.RESTRICTED_TLS)
      .tlsVersions(TlsVersion.TLS_1_3)
      .build()
    val specs = if (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0)
      listOf(strict, ConnectionSpec.CLEARTEXT) else listOf(strict)
    OkHttpClientProvider.setOkHttpClientFactory {
      // With a context, React Native adds a disk cache.
      OkHttpClientProvider.createClientBuilder(context)
        .cache(null)
        .connectionSpecs(specs)
        .followRedirects(false)
        .followSslRedirects(false)
        .sslSocketFactory(sockets, trustManager)
        .build()
    }
  }
}
