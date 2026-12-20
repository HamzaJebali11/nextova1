// Makes a new VAPID key pair for admin web push (Node's built-in crypto, no package). Run it on YOUR computer:
//   npm run vapid-keys
// It prints the three lines to copy into the server environment (Render › Environment). Keep the private key secret;
// it is not saved anywhere by this script. Making new keys later means every phone must enable notifications again.
import { generateVapidKeys } from '../modules/push/push.crypto.js'

const { publicKey, privateKey } = generateVapidKeys()
const subject = process.argv[2] && /^mailto:[^\s@]+@[^\s@]+$/.test(process.argv[2]) ? process.argv[2] : 'mailto:you@example.com'
process.stdout.write(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=${subject}\n`)
if (subject === 'mailto:you@example.com') process.stderr.write('Replace VAPID_SUBJECT with your own e-mail (npm run vapid-keys -- mailto:name@your-domain).\n')
