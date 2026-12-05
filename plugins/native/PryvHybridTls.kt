package dev.pryv.network

import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import java.security.KeyStore
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import org.conscrypt.Conscrypt

/** Configure the React Native fetch/XHR client before the React host is initialized. */
object PryvHybridTls {
  fun install(context: Context) {
    val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    trust.init(null as KeyStore?)
    val trustManager = trust.trustManagers.filterIsInstance<X509TrustManager>().single()
    val tls = SSLContext.getInstance("TLS", Conscrypt.newProvider())
    tls.init(null, arrayOf(trustManager), null)
    val sockets = tls.socketFactory
    Conscrypt.setNamedGroups(sockets, arrayOf("X25519MLKEM768", "X25519", "P-256", "P-384"))
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder(context)
        .followSslRedirects(false)
        .sslSocketFactory(sockets, trustManager)
        .build()
    }
  }
}
