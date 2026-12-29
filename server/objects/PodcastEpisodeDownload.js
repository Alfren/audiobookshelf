const Path = require('path')
const uuidv4 = require('uuid').v4
const { sanitizeFilename, filePathToPOSIX } = require('../utils/fileUtils')
const globals = require('../utils/globals')

/**
 * Characters that may separate filename format tokens. When a token is dropped
 * because its data is missing, a single following separator character is dropped too.
 */
const FORMAT_SEPARATORS = [' ', '_', '-', '.']

/**
 * Matches a run of separator characters (used to collapse separators left behind
 * by dropped format tokens)
 */
const FORMAT_SEPARATOR_RUN_RE = /([\s_.-])[\s_.-]+/g
const FORMAT_EDGE_SEPARATORS_RE = /^[\s_.-]+|[\s_.-]+$/g

class PodcastEpisodeDownload {
  constructor() {
    this.id = null
    /** @type {import('../utils/podcastUtils').RssPodcastEpisode} */
    this.rssPodcastEpisode = null

    this.url = null
    /** @type {import('../models/LibraryItem')} */
    this.libraryItem = null
    this.libraryId = null

    this.isAutoDownload = false
    this.isFinished = false
    this.failed = false

    this.appendRandomId = false

    this.targetFilename = null

    this.startedAt = null
    this.createdAt = null
    this.finishedAt = null
  }

  toJSONForClient() {
    return {
      id: this.id,
      episodeDisplayTitle: this.rssPodcastEpisode?.title ?? null,
      url: this.url,
      libraryItemId: this.libraryItemId,
      libraryId: this.libraryId || null,
      isFinished: this.isFinished,
      failed: this.failed,
      appendRandomId: this.appendRandomId,
      startedAt: this.startedAt,
      createdAt: this.createdAt,
      finishedAt: this.finishedAt,
      podcastTitle: this.libraryItem?.media.title ?? null,
      podcastExplicit: !!this.libraryItem?.media.explicit,
      season: this.rssPodcastEpisode?.season ?? null,
      episode: this.rssPodcastEpisode?.episode ?? null,
      episodeType: this.rssPodcastEpisode?.episodeType ?? 'full',
      publishedAt: this.rssPodcastEpisode?.publishedAt ?? null,
      guid: this.rssPodcastEpisode?.guid ?? null
    }
  }

  get urlFileExtension() {
    const cleanUrl = this.url.split('?')[0] // Remove query string
    return Path.extname(cleanUrl).substring(1).toLowerCase()
  }
  get fileExtension() {
    const extname = this.urlFileExtension
    if (globals.SupportedAudioTypes.includes(extname)) return extname
    return 'mp3'
  }
  get enclosureType() {
    const enclosureType = this.rssPodcastEpisode.enclosure.type
    return typeof enclosureType === 'string' ? enclosureType : null
  }
  get episodeTitle() {
    return this.rssPodcastEpisode.title
  }
  get targetPath() {
    return filePathToPOSIX(Path.join(this.libraryItem.path, this.targetFilename))
  }
  get targetRelPath() {
    return this.targetFilename
  }
  get libraryItemId() {
    return this.libraryItem?.id || null
  }
  get pubYear() {
    if (!this.rssPodcastEpisode.publishedAt) return null
    return new Date(this.rssPodcastEpisode.publishedAt).getFullYear()
  }

  /**
   * Podcast filename format configured on this podcast's media, e.g. "%S - %E - %T".
   * An empty (or non-string) format means the episode title is used as the filename,
   * which is the default behavior.
   *
   * @returns {string}
   */
  get filenameFormat() {
    const format = this.libraryItem?.media?.filenameFormat
    return typeof format === 'string' ? format : ''
  }

  /**
   * Builds the base filename (without extension or random id appendage) for this download.
   *
   * Supported format tokens (case-sensitive):
   *   %S - season number (itunes:season)
   *   %E - episode number (itunes:episode)
   *   %T - episode title
   *   %D - publish date as YYYY-MM-DD (UTC)
   *   %Y - publish year (UTC)
   *   %m - publish month (UTC, zero-padded)
   *   %d - publish day (UTC, zero-padded)
   *
   * Unrecognized % tokens are kept as-is. Numeric tokens are not zero-padded;
   * use %m/%d (or a literal prefix) for padded numbers.
   *
   * @param {string} title - episode title, used when no format is set or the formatted result is empty
   * @returns {string}
   */
  buildBaseFilename(title) {
    const trimmedTitle = title.trim()

    const format = this.filenameFormat
    if (!format.trim()) return trimmedTitle

    const formatted = this.applyFilenameFormat(format, this.rssPodcastEpisode)
    return formatted.trim() || trimmedTitle
  }

  /**
   * @param {import('../utils/podcastUtils').RssPodcastEpisode} episode
   * @returns {Object<string, string|null>} token values keyed by token character, null when the data is missing
   */
  getFilenameTokenValues(episode) {
    const publishedAt = episode.publishedAt
    const publishDate = typeof publishedAt === 'number' && !isNaN(publishedAt) ? new Date(publishedAt) : null
    const isoPublishDate = publishDate ? publishDate.toISOString() : null

    const trimmedValue = (value) => {
      return typeof value === 'string' && value.trim().length ? value.trim() : null
    }

    return {
      S: trimmedValue(episode.season),
      E: trimmedValue(episode.episode),
      T: trimmedValue(episode.title),
      D: isoPublishDate ? isoPublishDate.slice(0, 10) : null,
      Y: isoPublishDate ? String(publishDate.getUTCFullYear()) : null,
      m: isoPublishDate ? String(publishDate.getUTCMonth() + 1).padStart(2, '0') : null,
      d: isoPublishDate ? String(publishDate.getUTCDate()).padStart(2, '0') : null
    }
  }

  /**
   * Applies the podcast filename format, substituting tokens with episode data.
   *
   * Missing data handling: when a token's data is absent (%S/%E with no season/episode
   * number, %D/%Y/%m/%d with no valid publish date), the token is dropped together with
   * the separator character that immediately follows it, if that character is a space,
   * underscore, hyphen or period. When any token was dropped, runs of separator
   * characters left behind are collapsed to their first character and leading/trailing
   * separators are trimmed, so e.g. "%S - %T" degrades to just the title when the
   * episode has no season.
   *
   * @param {string} format
   * @param {import('../utils/podcastUtils').RssPodcastEpisode} episode
   * @returns {string} the formatted filename, or '' when every token was dropped
   */
  applyFilenameFormat(format, episode) {
    const tokenValues = this.getFilenameTokenValues(episode)

    let formatted = ''
    let droppedToken = false

    let index = 0
    while (index < format.length) {
      const char = format[index]
      const nextChar = index + 1 < format.length ? format[index + 1] : null

      if (char === '%' && nextChar && Object.prototype.hasOwnProperty.call(tokenValues, nextChar)) {
        const value = tokenValues[nextChar]
        index += 2
        if (value !== null) {
          formatted += value
        } else {
          // Missing data: drop the token and the separator character that follows it
          droppedToken = true
          if (FORMAT_SEPARATORS.includes(format[index])) index += 1
        }
        continue
      }

      formatted += char
      index += 1
    }

    if (!droppedToken) return formatted

    return formatted.replace(FORMAT_SEPARATOR_RUN_RE, '$1').replace(FORMAT_EDGE_SEPARATORS_RE, '')
  }

  /**
   * @param {string} title
   */
  getSanitizedFilename(title) {
    const appendage = this.appendRandomId ? ` (${this.id})` : ''
    const filename = `${this.buildBaseFilename(title)}${appendage}.${this.fileExtension}`
    return sanitizeFilename(filename)
  }

  /**
   * @param {boolean} appendRandomId
   */
  setAppendRandomId(appendRandomId) {
    this.appendRandomId = appendRandomId
    this.targetFilename = this.getSanitizedFilename(this.rssPodcastEpisode.title || '')
  }

  /**
   *
   * @param {import('../utils/podcastUtils').RssPodcastEpisode} rssPodcastEpisode - from rss feed
   * @param {import('../models/LibraryItem')} libraryItem
   * @param {*} isAutoDownload
   * @param {*} libraryId
   */
  setData(rssPodcastEpisode, libraryItem, isAutoDownload, libraryId) {
    this.id = uuidv4()
    this.rssPodcastEpisode = rssPodcastEpisode
    this.libraryItem = libraryItem

    const url = rssPodcastEpisode.enclosure.url
    if (decodeURIComponent(url) !== url) {
      // Already encoded
      this.url = url
    } else {
      this.url = encodeURI(url)
    }

    this.targetFilename = this.getSanitizedFilename(this.rssPodcastEpisode.title || '')

    this.isAutoDownload = isAutoDownload
    this.createdAt = Date.now()
    this.libraryId = libraryId
  }

  setFinished(success) {
    this.finishedAt = Date.now()
    this.isFinished = true
    this.failed = !success
  }
}
module.exports = PodcastEpisodeDownload
