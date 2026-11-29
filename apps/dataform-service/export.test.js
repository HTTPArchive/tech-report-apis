import test from 'node:test'
import assert from 'node:assert'
import { PassThrough, Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { createCsvStreamTransform, createJsonStreamTransform, formatCsv } from './storage.js'

async function collectStream (inputStream, transform) {
  const chunks = []
  const sink = new PassThrough()
  sink.on('data', chunk => chunks.push(chunk))
  await pipeline(inputStream, transform, sink)
  return Buffer.concat(chunks).toString('utf8')
}

test('formatCsv formats array of objects into CSV', () => {
  const data = [
    { body_hash: 'abc123hash', type: 'script', num_origins: 150, sample_url: 'https://example.com/a.js' },
    { body_hash: 'def456hash', type: 'css', num_origins: 200, sample_url: 'https://example.com/b,c.css' }
  ]

  const csv = formatCsv(data)
  const lines = csv.split('\n')

  assert.strictEqual(lines.length, 3)
  assert.strictEqual(lines[0], 'body_hash,type,num_origins,sample_url')
  assert.strictEqual(lines[1], 'abc123hash,script,150,https://example.com/a.js')
  assert.strictEqual(lines[2], 'def456hash,css,200,"https://example.com/b,c.css"')
})

test('formatCsv handles empty or non-array input', () => {
  assert.strictEqual(formatCsv([]), '')
  assert.strictEqual(formatCsv(null), '')
  assert.strictEqual(formatCsv(undefined), '')
})

test('file extension validation logic', () => {
  const isSupported = (name) => {
    const fileName = (name || '').toString().trim().toLowerCase()
    return fileName.endsWith('.csv') || fileName.endsWith('.json')
  }

  assert.strictEqual(isSupported('reports/public_hash_list.csv'), true)
  assert.strictEqual(isSupported('reports/summary.json'), true)
  assert.strictEqual(isSupported('reports/PUBLIC_HASH_LIST.CSV'), true)
  assert.strictEqual(isSupported('reports/summary.JSON'), true)
  assert.strictEqual(isSupported('reports/data.parquet'), false)
  assert.strictEqual(isSupported('reports/data.txt'), false)
  assert.strictEqual(isSupported(''), false)
  assert.strictEqual(isSupported(null), false)
})

test('createJsonStreamTransform serializes object streams to JSON arrays', async () => {
  const rows = [
    { name: 'React', count: 10 },
    { name: 'Vue', count: 5 }
  ]
  const json = await collectStream(Readable.from(rows), createJsonStreamTransform())
  assert.deepStrictEqual(JSON.parse(json), rows)

  const emptyJson = await collectStream(Readable.from([]), createJsonStreamTransform())
  assert.strictEqual(emptyJson, '[]')
})

test('createCsvStreamTransform matches formatCsv output for object streams', async () => {
  const rows = [
    { body_hash: 'abc123hash', type: 'script', num_origins: 150, sample_url: 'https://example.com/a.js' },
    { body_hash: 'def456hash', type: 'css', num_origins: 200, sample_url: 'https://example.com/b,c.css' }
  ]
  const streamedCsv = await collectStream(Readable.from(rows), createCsvStreamTransform())
  assert.strictEqual(streamedCsv, formatCsv(rows))

  const emptyCsv = await collectStream(Readable.from([]), createCsvStreamTransform())
  assert.strictEqual(emptyCsv, '')
})

test('pipeline rejects when an upstream stream emits an error', async () => {
  const failingSource = new Readable({
    objectMode: true,
    read () {
      this.destroy(new Error('upstream BigQuery read failure'))
    }
  })

  await assert.rejects(
    () => pipeline(failingSource, createJsonStreamTransform(), new PassThrough()),
    /upstream BigQuery read failure/
  )
})
