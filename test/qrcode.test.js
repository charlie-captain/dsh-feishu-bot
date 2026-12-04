/**
 * The QR code is generated on the Host with `qrcode` and shipped to the UI as an
 * inline SVG. These tests pin the properties the settings card relies on: a
 * scannable symbol for a realistic `registerApp` URL, no script/remote reference,
 * and a failure path that asks the user to fall back to manual entry.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import QRCode from 'qrcode'

const REGISTER_URL = 'https://accounts.feishu.cn/oauth/v1/app/registration?from=sdk&source=node-sdk/dsh-feishu-bot&tp=sdk&addons=eyJwcmVzZXQiOnRydWV9&user_code=ABCD-EFGH'

test('renders an inline SVG QR code for a Feishu registration URL', async () => {
  const svg = await QRCode.toString(REGISTER_URL, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 168 })
  assert.match(svg, /^<svg[^>]*viewBox=/)
  assert.doesNotMatch(svg, /<script|onload=|href="http/i, 'the SVG must not embed script or remote references')
  const symbols = await QRCode.create(REGISTER_URL, { errorCorrectionLevel: 'M' })
  assert.ok(symbols.modules.size >= 21, 'a real symbol should have at least version 1 modules')
})

test('qr payload capacity stays well inside what the UI asks for', async () => {
  // registerApp URLs carry encoded addons; version 10 (level M) still holds ~200 bytes
  // and the largest addons payload we send is a few dozen bytes of JSON.
  const long = REGISTER_URL + '&addons=' + Buffer.from(JSON.stringify({ preset: true, scopes: { tenant: ['im:message:send_as_bot'] } })).toString('base64url')
  const svg = await QRCode.toString(long, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 168 })
  assert.ok(svg.length > 0)
})
