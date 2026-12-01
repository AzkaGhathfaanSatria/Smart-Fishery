#!/usr/bin/env node
// Broker MQTT lokal untuk uji tanpa internet dan tanpa perangkat.
//   npm run broker
// Dashboard: Pengaturan -> Alamat broker "localhost", Port 8883. Simulator: npm run sim.
// Hanya untuk uji di laptopmu sendiri: tanpa password dan tanpa enkripsi.
import { createServer } from 'node:net'
import { createServer as createHttp } from 'node:http'
import { Aedes } from 'aedes'
import { WebSocketServer, createWebSocketStream } from 'ws'

const TCP_PORT = Number(process.env.MQTT_PORT || 1883)
const WS_PORT = Number(process.env.MQTT_WS_PORT || 8883)

const aedes = await Aedes.createBroker()

createServer(aedes.handle).listen(TCP_PORT, '127.0.0.1', () =>
  console.log(`MQTT (TCP)       mqtt://localhost:${TCP_PORT}   untuk simulator`),
)

const http = createHttp()
const wss = new WebSocketServer({
  server: http,
  path: '/mqtt',
  // Browser menolak sambungan jika server tidak menjawab subprotocol "mqtt"
  handleProtocols: (protocols) => (protocols.has('mqtt') ? 'mqtt' : [...protocols][0] ?? false),
})
wss.on('connection', (socket) => aedes.handle(createWebSocketStream(socket)))
http.listen(WS_PORT, '127.0.0.1', () =>
  console.log(`MQTT (WebSocket) ws://localhost:${WS_PORT}/mqtt  untuk dashboard`),
)

aedes.on('client', (c) => console.log(`+ ${c.id}`))
aedes.on('clientDisconnect', (c) => console.log(`- ${c.id}`))
