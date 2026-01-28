#!/usr/bin/env node

/**
 * Script auxiliar para enviar mensagens WhatsApp
 * Uso: node send-message.js <numero> <mensagem>
 * Exemplo: node send-message.js 5511999999999 "Olá, esta é uma mensagem de teste"
 */

import http from 'http'
import { URL } from 'url'

const args = process.argv.slice(2)

if (args.length < 2) {
    console.error('❌ Uso: node send-message.js <numero> <mensagem>')
    console.error('Exemplo: node send-message.js 5511999999999 "Olá, esta é uma mensagem"')
    process.exit(1)
}

const [number, ...messageParts] = args
const message = messageParts.join(' ')

const postData = new URLSearchParams({
    number: number,
    message: message
}).toString()

const options = {
    hostname: 'localhost',
    port: 3001,
    path: '/send',
    method: 'POST',
    headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
    }
}

const req = http.request(options, (res) => {
    let data = ''

    res.on('data', (chunk) => {
        data += chunk
    })

    res.on('end', () => {
        try {
            const result = JSON.parse(data)
            if (result.success) {
                console.log('✅ Mensagem enviada com sucesso!')
            } else {
                console.error('❌ Erro:', result.error)
                process.exit(1)
            }
        } catch (error) {
            console.error('❌ Erro ao processar resposta:', error.message)
            console.error('Resposta:', data)
            process.exit(1)
        }
    })
})

req.on('error', (error) => {
    console.error('❌ Erro ao conectar ao servidor:', error.message)
    console.error('Certifique-se de que o servidor WhatsApp está rodando em http://localhost:3001')
    process.exit(1)
})

req.write(postData)
req.end()
