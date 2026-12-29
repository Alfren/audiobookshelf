const { Request, Response, NextFunction } = require('express')
const Logger = require('../Logger')
const Database = require('../Database')
const libraryItemsBookFilters = require('../utils/queries/libraryItemsBookFilters')

const LibraryItemController = require('./LibraryItemController')

/**
 * Read-only OPDS catalog so eReaders can browse and download ebook files directly (#1953).
 * Feeds follow the OPDS 1.x Atom format: https://specs.opds.io/opds-1.1.html
 *
 * Scope of this MVP: catalog root (libraries) -> library acquisition feed (ebook items) ->
 * ebook file + cover, secured with HTTP Basic auth (see server/auth/OpdsBasicAuth.js).
 * Deferred: OPDS-PS (progress sync), opds:search, series/author/collection navigation, pagination.
 */

/** OPDS 1.x feed content types */
const OPDS_FEED_TYPE_NAVIGATION = 'application/atom+xml;profile=opds-catalog;kind=navigation'
const OPDS_FEED_TYPE_ACQUISITION = 'application/atom+xml;profile=opds-catalog;kind=acquisition'

/** OPDS 1.x link relations */
const SUBSECTION_REL = 'subsection'
const ACQUISITION_REL = 'http://opds-spec.org/acquisition'
const IMAGE_REL = 'http://opds-spec.org/image'
const IMAGE_THUMBNAIL_REL = 'http://opds-spec.org/image/thumbnail'

/** Stable identifier for the catalog root feed */
const OPDS_ROOT_FEED_ID = 'urn:uuid:8a1f4d3e-9b7c-4e2a-a4d8-2f6b1c0e5a79'

/** Mime types for ebook formats (see globals.SupportedEbookTypes) */
const EBOOK_MIME_TYPES = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  mobi: 'application/x-mobipocket-ebook',
  azw: 'application/vnd.amazon.ebook',
  azw3: 'application/vnd.amazon.mobi8-ebook',
  cbr: 'application/vnd.comicbook-rar',
  cbz: 'application/vnd.comicbook+zip',
  txt: 'text/plain'
}

/**
 * Escape a value for safe embedding in XML text nodes or attribute values.
 * Strips characters that are invalid in XML 1.0 and escapes the five predefined entities.
 * All user/library-controlled strings (titles, authors, library names, URLs) must pass
 * through this before being added to a feed.
 *
 * @param {*} value
 * @returns {string}
 */
function escapeXml(value) {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * @param {*} value
 * @param {string} fallback - ISO date string used when value is missing or invalid
 * @returns {string}
 */
function toIsoString(value, fallback) {
  const date = value ? new Date(value) : null
  return date && !isNaN(date.getTime()) ? date.toISOString() : fallback
}

/**
 * Base URL for absolute feed links (host + router base path). Set by Server.js on every request.
 *
 * @param {Request} req
 * @returns {string}
 */
function getBaseUrl(req) {
  return typeof req.originalHostPrefix === 'string' ? req.originalHostPrefix : ''
}

/**
 * Build a navigation entry for a book library, shown in the catalog root
 *
 * @param {{ baseUrl:string, library:import('../models/Library'), updatedAt:string }} options
 * @returns {string}
 */
function buildLibraryNavigationEntry(options) {
  const { baseUrl, library, updatedAt } = options
  const href = `${baseUrl}/opds/libraries/${library.id}`
  return ['    <entry>', `      <id>urn:uuid:${library.id}</id>`, `      <title>${escapeXml(library.name)}</title>`, `      <updated>${updatedAt}</updated>`, `      <link rel="${SUBSECTION_REL}" type="${OPDS_FEED_TYPE_ACQUISITION}" href="${escapeXml(href)}" />`, '    </entry>'].join('\n')
}

/**
 * Build the catalog root navigation feed listing the user's accessible book libraries
 *
 * @param {{ baseUrl:string, libraries:import('../models/Library')[], updatedAt:string }} options
 * @returns {string}
 */
function buildRootCatalogFeed(options) {
  const { baseUrl, libraries, updatedAt } = options
  const entries = libraries.map((library) => buildLibraryNavigationEntry({ baseUrl, library, updatedAt }))

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">',
    `  <id>${OPDS_ROOT_FEED_ID}</id>`,
    '  <title>audiobookshelf</title>',
    `  <updated>${updatedAt}</updated>`,
    '  <author>',
    '    <name>audiobookshelf</name>',
    '  </author>',
    `  <link rel="self" type="${OPDS_FEED_TYPE_NAVIGATION}" href="${escapeXml(`${baseUrl}/opds`)}" />`,
    `  <link rel="start" type="${OPDS_FEED_TYPE_NAVIGATION}" href="${escapeXml(`${baseUrl}/opds`)}" />`,
    ...entries,
    '</feed>',
    ''
  ].join('\n')
}

/**
 * Build an acquisition entry for a book library item that has an ebook file
 *
 * @param {{ baseUrl:string, libraryItem:import('../models/LibraryItem'), updatedAt:string }} options
 * @returns {string}
 */
function buildBookAcquisitionEntry(options) {
  const { baseUrl, libraryItem, updatedAt } = options
  const book = libraryItem.media
  const ebookFile = book.ebookFile
  const ebookFormat = String(ebookFile?.ebookFormat || ebookFile?.metadata?.format || '').toLowerCase()
  const mimeType = EBOOK_MIME_TYPES[ebookFormat] || 'application/octet-stream'
  const coverHref = `${baseUrl}/opds/items/${libraryItem.id}/cover`
  const ebookHref = `${baseUrl}/opds/items/${libraryItem.id}/ebook`

  const lines = ['    <entry>', `      <id>urn:uuid:${libraryItem.id}</id>`, `      <title>${escapeXml(book.title || libraryItem.title)}</title>`, `      <updated>${toIsoString(libraryItem.updatedAt, updatedAt)}</updated>`]

  for (const author of book.authors || []) {
    lines.push('      <author>', `        <name>${escapeXml(author.name)}</name>`, '      </author>')
  }

  if (book.language) {
    lines.push(`      <dc:language>${escapeXml(book.language)}</dc:language>`)
  }

  lines.push(`      <link rel="${IMAGE_REL}" type="image/jpeg" href="${escapeXml(coverHref)}" />`, `      <link rel="${IMAGE_THUMBNAIL_REL}" type="image/jpeg" href="${escapeXml(`${coverHref}?width=300&height=300`)}" />`, `      <link rel="${ACQUISITION_REL}" type="${escapeXml(mimeType)}" href="${escapeXml(ebookHref)}" />`)

  lines.push('    </entry>')
  return lines.join('\n')
}

/**
 * Build the acquisition feed for a library, listing its ebook items
 *
 * @param {{ baseUrl:string, library:import('../models/Library'), libraryItems:import('../models/LibraryItem')[], updatedAt:string }} options
 * @returns {string}
 */
function buildLibraryAcquisitionFeed(options) {
  const { baseUrl, library, libraryItems, updatedAt } = options
  const entries = libraryItems.map((libraryItem) => buildBookAcquisitionEntry({ baseUrl, libraryItem, updatedAt }))

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/" xmlns:opds="http://opds-spec.org/2010/catalog">',
    `  <id>urn:uuid:${library.id}</id>`,
    `  <title>${escapeXml(library.name)}</title>`,
    `  <updated>${updatedAt}</updated>`,
    '  <author>',
    '    <name>audiobookshelf</name>',
    '  </author>',
    `  <link rel="self" type="${OPDS_FEED_TYPE_ACQUISITION}" href="${escapeXml(`${baseUrl}/opds/libraries/${library.id}`)}" />`,
    `  <link rel="start" type="${OPDS_FEED_TYPE_NAVIGATION}" href="${escapeXml(`${baseUrl}/opds`)}" />`,
    `  <link rel="up" type="${OPDS_FEED_TYPE_NAVIGATION}" href="${escapeXml(`${baseUrl}/opds`)}" />`,
    ...entries,
    '</feed>',
    ''
  ].join('\n')
}

class OpdsController {
  constructor() {}

  /**
   * GET /opds
   * Catalog root: navigation entries for each book library the user can access
   *
   * @param {Request} req
   * @param {Response} res
   */
  async getRootCatalog(req, res) {
    const libraries = await Database.libraryModel.getAllWithFolders()

    // Only book libraries can contain ebook files, so podcast libraries are excluded
    const accessibleLibraries = libraries.filter((library) => library.mediaType === 'book' && req.user.checkCanAccessLibrary(library.id))

    const feed = buildRootCatalogFeed({
      baseUrl: getBaseUrl(req),
      libraries: accessibleLibraries,
      updatedAt: new Date().toISOString()
    })

    res.set('Content-Type', OPDS_FEED_TYPE_NAVIGATION)
    res.send(feed)
  }

  /**
   * GET /opds/libraries/:id
   * Acquisition feed listing the ebook items in a library, filtered by user permissions
   *
   * @param {Request} req
   * @param {Response} res
   */
  async getLibraryFeed(req, res) {
    const libraryId = req.params.id
    if (!req.user.checkCanAccessLibrary(libraryId)) {
      Logger.warn(`[OpdsController] Library ${libraryId} not accessible to user "${req.user.username}"`)
      return res.sendStatus(403)
    }

    const library = await Database.libraryModel.findByPk(libraryId)
    if (!library) {
      return res.sendStatus(404)
    }

    // Books with a primary ebook file. User permissions (explicit content, tags) are applied in the query
    const { libraryItems } = await libraryItemsBookFilters.getFilteredLibraryItems(libraryId, req.user, 'ebooks', 'ebook', 'media.metadata.title', false, false, [], null, 0)

    const feed = buildLibraryAcquisitionFeed({
      baseUrl: getBaseUrl(req),
      library,
      libraryItems,
      updatedAt: new Date().toISOString()
    })

    res.set('Content-Type', OPDS_FEED_TYPE_ACQUISITION)
    res.send(feed)
  }

  /**
   * Middleware for OPDS item routes (ebook + cover)
   * Same per-item access checks as LibraryItemController.middleware
   *
   * @param {Request} req
   * @param {Response} res
   * @param {NextFunction} next
   */
  async middleware(req, res, next) {
    req.libraryItem = await Database.libraryItemModel.getExpandedById(req.params.id)
    if (!req.libraryItem?.media) {
      return res.sendStatus(404)
    }

    if (!req.user.checkCanAccessLibraryItem(req.libraryItem)) {
      return res.sendStatus(403)
    }

    next()
  }

  /**
   * GET /opds/items/:id/ebook/:fileid?
   * Serve the ebook file. Reuses LibraryItemController.getEBookFile (X-Accel / sendFile).
   * Item access is checked by middleware.
   *
   * @param {Request} req
   * @param {Response} res
   */
  async getEBookFile(req, res) {
    await LibraryItemController.getEBookFile(req, res)
  }

  /**
   * GET /opds/items/:id/cover
   * Serve the item cover. Reuses LibraryItemController.getCover.
   * Item access is checked by middleware.
   *
   * @param {Request} req
   * @param {Response} res
   */
  async getCover(req, res) {
    await LibraryItemController.getCover(req, res)
  }
}

module.exports = new OpdsController()
