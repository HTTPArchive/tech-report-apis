import { Storage } from '@google-cloud/storage'
import { logger } from '@httparchive/shared'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import zlib from 'zlib'

const storage = new Storage()

function escapeCell (val) {
  if (val === null || val === undefined) return ''
  const str = String(val)
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function formatCsv (data) {
  if (!Array.isArray(data) || data.length === 0) {
    return ''
  }
  const headers = Object.keys(data[0])
  const headerRow = headers.map(escapeCell).join(',')
  const rows = data.map(row => headers.map(h => escapeCell(row[h])).join(','))
  return [headerRow, ...rows].join('\n')
}

export function createJsonStreamTransform () {
  let isFirst = true

  return new Transform({
    writableObjectMode: true,
    readableObjectMode: false,
    transform (row, _encoding, callback) {
      try {
        const prefix = isFirst ? '[' : ','
        isFirst = false
        callback(null, `${prefix}${JSON.stringify(row)}`)
      } catch (err) {
        callback(err)
      }
    },
    flush (callback) {
      callback(null, isFirst ? '[]' : ']')
    }
  })
}

export function createCsvStreamTransform () {
  let headers = null

  return new Transform({
    writableObjectMode: true,
    readableObjectMode: false,
    transform (row, _encoding, callback) {
      try {
        if (!headers) {
          headers = Object.keys(row)
          const headerRow = headers.map(escapeCell).join(',')
          const firstRow = headers.map(h => escapeCell(row[h])).join(',')
          callback(null, `${headerRow}\n${firstRow}`)
        } else {
          const line = headers.map(h => escapeCell(row[h])).join(',')
          callback(null, `\n${line}`)
        }
      } catch (err) {
        callback(err)
      }
    }
  })
}

export class StorageUpload {
  constructor (bucket) {
    this.bucket = bucket
  }

  _toObjectStream (dataOrStream) {
    if (dataOrStream && typeof dataOrStream.pipe === 'function') {
      return dataOrStream
    }
    return Readable.from(Array.isArray(dataOrStream) ? dataOrStream : [])
  }

  async exportToJson (dataOrStream, fileName) {
    const bucket = storage.bucket(this.bucket)
    const file = bucket.file(fileName)

    await pipeline(
      this._toObjectStream(dataOrStream),
      createJsonStreamTransform(),
      zlib.createGzip(),
      file.createWriteStream({
        metadata: {
          contentEncoding: 'gzip',
          contentType: 'application/json'
        }
      })
    )

    logger.info(`File ${fileName} successfully written to ${this.bucket}`, { bucket: this.bucket, fileName })
  }

  async exportToCsv (dataOrStream, fileName) {
    const bucket = storage.bucket(this.bucket)
    const file = bucket.file(fileName)

    await pipeline(
      this._toObjectStream(dataOrStream),
      createCsvStreamTransform(),
      zlib.createGzip(),
      file.createWriteStream({
        metadata: {
          contentEncoding: 'gzip',
          contentType: 'text/csv'
        }
      })
    )

    logger.info(`File ${fileName} successfully written to ${this.bucket}`, { bucket: this.bucket, fileName })
  }
}
