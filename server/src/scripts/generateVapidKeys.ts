import * as webPush from 'web-push';

/**
 * Generates a fresh VAPID keypair locally for Web Push notifications.
 * Run manually and store privately in your environment (never commit real private keys).
 */
const keys = webPush.generateVAPIDKeys();
console.log('VAPID_PUBLIC_KEY=' + keys.publicKey);
console.log('VAPID_PRIVATE_KEY=' + keys.privateKey);
console.log('VAPID_SUBJECT=mailto:admin@example.com');
