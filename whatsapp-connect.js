import makeWASocket, { DisconnectReason, useMultiFileAuthState, Browsers } from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import qrcode from 'qrcode-terminal'
import http from 'http'
import { parse } from 'url'
import { readdir, unlink } from 'fs/promises'
import { join } from 'path'

// Global socket instance
let sock = null

/**
 * Clean up unnecessary files in auth_info_baileys folder
 * Keeps only creds.json and session-*.json files
 */
async function cleanupAuthFiles() {
    try {
        const authDir = 'auth_info_baileys'
        const files = await readdir(authDir)

        for (const file of files) {
            // Keep only creds.json and session-*.json files
            if (file !== 'creds.json' && !file.match(/^session-.*\.json$/)) {
                const filePath = join(authDir, file)
                await unlink(filePath)
                console.log(`🗑️  Deleted unnecessary file: ${file}`)
            }
        }
    } catch (error) {
        // Ignore errors (directory might not exist or file already deleted)
        if (error.code !== 'ENOENT') {
            console.warn('Warning: Could not cleanup auth files:', error.message)
        }
    }
}

/**
 * Format phone number to WhatsApp JID format
 * @param {string} number - Phone number (can include +, spaces, dashes, parentheses)
 * @returns {string} - Formatted JID (e.g., "5511999999999@s.whatsapp.net")
 */
function formatToJID(number) {
    // Remove all non-digit characters
    const digitsOnly = number.replace(/\D/g, '')

    // If number doesn't start with country code, you might need to add it
    // For now, we'll use the number as-is
    return `${digitsOnly}@s.whatsapp.net`
}

/**
 * Send a WhatsApp message
 * @param {string} number - Recipient phone number (can include +, spaces, etc.)
 * @param {string} message - Message text to send
 * @returns {Promise<Object>} - Message result
 */
export async function sendMessage(number, message) {
    if (!sock) {
        throw new Error('WhatsApp socket not connected. Please wait for connection.')
    }

    const jid = formatToJID(number)

    try {
        const result = await sock.sendMessage(jid, { text: message })
        console.log(`✅ Message sent to ${number} (${jid})`)

        // Clean up unnecessary files after sending message
        await cleanupAuthFiles()

        return result
    } catch (error) {
        console.error(`❌ Error sending message to ${number}:`, error.message)
        throw error
    }
}

async function connectToWhatsApp() {
    // Load authentication state from files
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys')

    // Create socket
    sock = makeWASocket({
        auth: state,
        // Optional: customize browser name (uncomment to use)
        // browser: Browsers.ubuntu('WhatsApp Bot'),
        // Optional: receive full history
        // syncFullHistory: true,
    })

    // Handle connection updates
    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update

        // Handle QR code generation
        if (qr) {
            console.log('\n📱 Scan this QR code with WhatsApp on your phone:')
            qrcode.generate(qr, { small: true })
            console.log('\n')
        }

        if (connection === 'close') {
            const shouldReconnect = (lastDisconnect?.error instanceof Boom)?.output?.statusCode !== DisconnectReason.loggedOut

            console.log('Connection closed due to ', lastDisconnect?.error, ', reconnecting ', shouldReconnect)

            // Reconnect if not logged out
            if (shouldReconnect) {
                connectToWhatsApp()
            }
        } else if (connection === 'open') {
            console.log('✅ Opened connection')
            console.log('📡 HTTP server ready at http://localhost:3001')
            console.log('💡 Use: curl -X POST http://localhost:3001/send -d "number=5511999999999&message=Hello"')
        } else if (connection === 'connecting') {
            console.log('🔄 Connecting...')
        }
    })

    // Optional: Handle incoming messages (commented out by default)
    // Uncomment if you want to receive and process messages
    /*
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const m of messages) {
            if (!m.key.fromMe && m.message) {
                console.log('📨 Received message from', m.key.remoteJid)
                console.log('Message:', JSON.stringify(m, undefined, 2))
            }
        }
    })
    */

    // Optional: Handle message updates (commented out by default)
    /*
    sock.ev.on('messages.update', (updates) => {
        for (const update of updates) {
            console.log('📝 Message update:', update)
        }
    })
    */

    // Optional: Handle chat updates (commented out by default)
    /*
    sock.ev.on('chats.update', (updates) => {
        for (const update of updates) {
            console.log('💬 Chat update:', update)
        }
    })
    */

    // Optional: Handle contacts updates (commented out by default)
    /*
    sock.ev.on('contacts.upsert', (contacts) => {
        console.log('👤 Contacts updated:', contacts)
    })
    */

    // Optional: Handle presence updates (commented out by default)
    /*
    sock.ev.on('presence.update', (update) => {
        console.log('👁️ Presence update:', update)
    })
    */

    // Save credentials whenever they are updated
    sock.ev.on('creds.update', saveCreds)

    // Optional: Handle call events (commented out by default)
    /*
    sock.ev.on('call', async (call) => {
        console.log('📞 Incoming call:', call)
        // await sock.rejectCall(call.id, call.from)
    })
    */

    return sock
}

// Create HTTP server to receive send commands
const server = http.createServer(async (req, res) => {
    const parsedUrl = parse(req.url, true)

    // Enable CORS
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

    if (req.method === 'OPTIONS') {
        res.writeHead(200)
        res.end()
        return
    }

    if (parsedUrl.pathname === '/send' && req.method === 'POST') {
        let body = ''

        req.on('data', chunk => {
            body += chunk.toString()
        })

        req.on('end', async () => {
            try {
                // Parse form data or JSON
                let data = {}
                if (body.startsWith('{')) {
                    data = JSON.parse(body)
                } else {
                    // Parse URL-encoded form data
                    body.split('&').forEach(pair => {
                        const [key, value] = pair.split('=')
                        // Replace + with space before decoding (URL encoding standard)
                        const decodedValue = decodeURIComponent(value.replace(/\+/g, ' '))
                        data[key] = decodedValue
                    })
                }

                const { number, message } = data

                if (!number || !message) {
                    res.writeHead(400, { 'Content-Type': 'application/json' })
                    res.end(JSON.stringify({ error: 'Missing number or message' }))
                    return
                }

                const result = await sendMessage(number, message)

                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({
                    success: true,
                    message: 'Message sent successfully',
                    result
                }))
            } catch (error) {
                res.writeHead(500, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({
                    success: false,
                    error: error.message
                }))
            }
        })
    } else if (parsedUrl.pathname === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
            connected: sock !== null,
            status: sock ? 'ready' : 'connecting'
        }))
    } else {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Not found' }))
    }
})

// Start HTTP server
server.listen(3001, () => {
    console.log('🚀 HTTP server started on port 3001')
})

// Start the WhatsApp connection
connectToWhatsApp().catch((err) => {
    console.error('Failed to connect:', err)
    process.exit(1)
})
