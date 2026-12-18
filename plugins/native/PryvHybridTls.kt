package dev.pryv.network

import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import java.security.KeyStore
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.CipherSuite
import okhttp3.ConnectionSpec
import okhttp3.TlsVersion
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
    Conscrypt.setNamedGroups(
      sockets,
      arrayOf("X25519MLKEM768", "SecP256r1MLKEM768", "X25519", "P-256", "P-384")
    )
    val pqSpec = ConnectionSpec.Builder(ConnectionSpec.RESTRICTED_TLS)
      .tlsVersions(TlsVersion.TLS_1_3, TlsVersion.TLS_1_2)
      .cipherSuites(
        CipherSuite.TLS_AES_256_GCM_SHA384,
        CipherSuite.TLS_CHACHA20_POLY1305_SHA256,
        CipherSuite.TLS_AES_128_GCM_SHA256,
        CipherSuite.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384,
        CipherSuite.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
        CipherSuite.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256,
        CipherSuite.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256,
        CipherSuite.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256,
        CipherSuite.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256
      )
      .build()
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder(context)
        .connectionSpecs(listOf(pqSpec))
        .followSslRedirects(false)
        .sslSocketFactory(sockets, trustManager)
        .build()
    }
  }
}
