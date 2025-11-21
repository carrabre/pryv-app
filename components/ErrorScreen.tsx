import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ThemedView } from './ThemedView';
import { ThemedText } from './ThemedText';
import { ThemedButton } from './ThemedButton';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from '@/hooks/useThemeColor';

interface ErrorScreenProps {
    message?: string;
    onRetry?: () => void;
}

export function ErrorScreen({ message = 'Failed to connect to server', onRetry }: ErrorScreenProps) {
    const iconColor = useThemeColor({}, 'text');

    return (
        <ThemedView style={styles.container}>
            <View style={styles.content}>
                <Ionicons name="cloud-offline-outline" size={64} color={iconColor} style={styles.icon} />

                <ThemedText type="title" style={styles.title}>
                    Connection Error
                </ThemedText>

                <ThemedText style={styles.message}>
                    {message}
                </ThemedText>

                <View style={styles.buttonContainer}>
                    <ThemedButton
                        title="Retry Connection"
                        onPress={onRetry}
                        variant="primary"
                    />
                </View>
            </View>
        </ThemedView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    content: {
        alignItems: 'center',
        maxWidth: 400,
        width: '100%',
    },
    icon: {
        marginBottom: 24,
    },
    title: {
        textAlign: 'center',
        marginBottom: 12,
    },
    message: {
        textAlign: 'center',
        marginBottom: 32,
        opacity: 0.8,
    },
    buttonContainer: {
        width: '100%',
        maxWidth: 200,
        height: 50,
    },
});
