const { expect } = require('chai')

const PodcastEpisodeDownload = require('../../../server/objects/PodcastEpisodeDownload')

/**
 * Builds a minimal RssPodcastEpisode-like object for filename tests
 *
 * @param {Object} [overrides]
 * @returns {import('../../../server/utils/podcastUtils').RssPodcastEpisode}
 */
function buildRssEpisode(overrides = {}) {
  return {
    title: 'Hello World',
    subtitle: '',
    description: '',
    descriptionPlain: '',
    pubDate: '',
    episodeType: 'full',
    season: '',
    episode: '',
    author: '',
    duration: '',
    durationSeconds: null,
    explicit: '',
    publishedAt: null,
    enclosure: { url: 'https://example.com/episode.mp3', type: 'audio/mpeg' },
    guid: 'guid-1',
    chaptersUrl: null,
    chaptersType: null,
    chapters: [],
    ...overrides
  }
}

/**
 * Creates a PodcastEpisodeDownload with setData() applied.
 *
 * @param {Object} [options]
 * @param {string|null|undefined} [options.filenameFormat] - value set on libraryItem.media.filenameFormat. Undefined leaves the field unset.
 * @param {Object} [options.episodeOverrides] - overrides for the rss episode
 * @returns {PodcastEpisodeDownload}
 */
function buildDownload({ filenameFormat, episodeOverrides } = {}) {
  const download = new PodcastEpisodeDownload()
  const media = filenameFormat === undefined ? {} : { filenameFormat }
  const libraryItem = { id: 'li-1', path: '/podcasts/Test Podcast', media }
  download.setData(buildRssEpisode(episodeOverrides), libraryItem, false, 'lib-1')
  return download
}

describe('PodcastEpisodeDownload', () => {
  describe('default behavior (no filename format)', () => {
    it('uses the episode title as the filename when no format is set', () => {
      const download = buildDownload()
      expect(download.targetFilename).to.equal('Hello World.mp3')
      expect(download.targetRelPath).to.equal('Hello World.mp3')
    })

    it('uses the episode title as the filename when the format is an empty string', () => {
      const download = buildDownload({ filenameFormat: '' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('uses the episode title as the filename when the format is null (e.g. row from before the migration)', () => {
      const download = buildDownload({ filenameFormat: null })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('uses the episode title as the filename when the format is not a string', () => {
      const download = buildDownload({ filenameFormat: 123 })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('trims the episode title', () => {
      const download = buildDownload({ episodeOverrides: { title: '  Hello  ' } })
      expect(download.targetFilename).to.equal('Hello.mp3')
    })

    it('falls back to mp3 when the enclosure has no supported extension', () => {
      const download = buildDownload({ episodeOverrides: { enclosure: { url: 'https://example.com/episode', type: 'audio/mpeg' } } })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('targets the episode file inside the podcast folder', () => {
      const download = buildDownload()
      expect(download.targetPath).to.equal('/podcasts/Test Podcast/Hello World.mp3')
    })
  })

  describe('filename format tokens', () => {
    const publishedAt = Date.parse('2024-01-03T10:00:00.000Z')

    it('%T alone is byte-identical to the default title-only behavior', () => {
      const download = buildDownload({ filenameFormat: '%T' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('supports season, episode and title tokens', () => {
      const download = buildDownload({
        filenameFormat: '%S - %E - %T',
        episodeOverrides: { season: '2', episode: '4' }
      })
      expect(download.targetFilename).to.equal('2 - 4 - Hello World.mp3')
    })

    it('supports the issue example format (episode, ISO date, title)', () => {
      const download = buildDownload({
        filenameFormat: '%E_%D_%T',
        episodeOverrides: { episode: '4', publishedAt }
      })
      expect(download.targetFilename).to.equal('4_2024-01-03_Hello World.mp3')
    })

    it('supports date component tokens', () => {
      const full = buildDownload({ filenameFormat: '%Y-%m-%d', episodeOverrides: { publishedAt } })
      expect(full.targetFilename).to.equal('2024-01-03.mp3')

      const yearMonth = buildDownload({ filenameFormat: '%Y-%m', episodeOverrides: { publishedAt } })
      expect(yearMonth.targetFilename).to.equal('2024-01.mp3')

      const monthDay = buildDownload({ filenameFormat: '%m%d', episodeOverrides: { publishedAt } })
      expect(monthDay.targetFilename).to.equal('0103.mp3')
    })

    it('does not zero-pad season and episode numbers', () => {
      const download = buildDownload({ filenameFormat: '%S_%E', episodeOverrides: { season: '4', episode: '7' } })
      expect(download.targetFilename).to.equal('4_7.mp3')
    })

    it('keeps literal text and unrecognized tokens as-is', () => {
      const download = buildDownload({ filenameFormat: '%T %X (100%% done)' })
      expect(download.targetFilename).to.equal('Hello World %X (100%% done).mp3')
    })

    it('is case-sensitive (%s and %e are not tokens)', () => {
      const download = buildDownload({ filenameFormat: '%s_%e', episodeOverrides: { season: '2', episode: '4' } })
      expect(download.targetFilename).to.equal('%s_%e.mp3')
    })

    it('formats the filename when the format is whitespace only', () => {
      const download = buildDownload({ filenameFormat: '   ' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })
  })

  describe('missing data handling (token drop rule)', () => {
    const publishedAt = Date.parse('2024-01-03T10:00:00.000Z')

    it('drops %S and its separator when the episode has no season', () => {
      const download = buildDownload({ filenameFormat: '%S - %T' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('drops %E and its separator when the episode has no episode number', () => {
      const download = buildDownload({ filenameFormat: '%E - %T' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('drops multiple missing tokens with their separators', () => {
      const download = buildDownload({ filenameFormat: '%S_%E - %T' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('keeps present tokens when a following token is missing', () => {
      const download = buildDownload({ filenameFormat: '%S_%E_%T', episodeOverrides: { season: '1' } })
      expect(download.targetFilename).to.equal('1_Hello World.mp3')
    })

    it('drops %D and its separator when the episode has no publish date', () => {
      const download = buildDownload({ filenameFormat: '%D - %T' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('drops all date tokens when the episode has no publish date', () => {
      const download = buildDownload({ filenameFormat: '%Y-%m - %T' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })

    it('falls back to the episode title when the format produces an empty filename', () => {
      const onlySeason = buildDownload({ filenameFormat: '%S' })
      expect(onlySeason.targetFilename).to.equal('Hello World.mp3')

      const noSeparators = buildDownload({ filenameFormat: '%S%E' })
      expect(noSeparators.targetFilename).to.equal('Hello World.mp3')
    })

    it('drops the token but keeps following characters when the next character is not a separator', () => {
      // ")" is not a separator, so only the token itself is dropped
      const download = buildDownload({ filenameFormat: '%T (%E)' })
      expect(download.targetFilename).to.equal('Hello World ().mp3')
    })

    it('uses the publish date in UTC', () => {
      // 2024-01-03T23:30:00 in a timezone ahead of UTC would be 2024-01-04 locally
      const download = buildDownload({ filenameFormat: '%D', episodeOverrides: { publishedAt: Date.parse('2024-01-03T23:30:00.000Z') } })
      expect(download.targetFilename).to.equal('2024-01-03.mp3')
    })
  })

  describe('sanitization of formatted filenames', () => {
    it('sanitizes path separators coming from episode data', () => {
      const download = buildDownload({ filenameFormat: '%T', episodeOverrides: { title: 'Bad/Title' } })
      expect(download.targetFilename).to.equal('BadTitle.mp3')
    })

    it('replaces colons coming from episode data', () => {
      const download = buildDownload({ filenameFormat: '%T', episodeOverrides: { title: 'Hello: World' } })
      expect(download.targetFilename).to.equal('Hello - World.mp3')
    })

    it('removes control characters coming from episode data', () => {
      const download = buildDownload({ filenameFormat: '%T', episodeOverrides: { title: 'Hello\u0001World' } })
      expect(download.targetFilename).to.equal('HelloWorld.mp3')
    })

    it('sanitizes illegal characters written literally in the format', () => {
      const download = buildDownload({ filenameFormat: '%T<>|' })
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })
  })

  describe('appendRandomId collision handling', () => {
    const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

    it('appends the random id to the default title-only filename', () => {
      const download = buildDownload()
      download.setAppendRandomId(true)
      expect(download.targetFilename).to.match(new RegExp(`^Hello World \\(${uuidPattern}\\)\\.mp3$`))
    })

    it('appends the random id to the formatted filename', () => {
      const download = buildDownload({ filenameFormat: '%S - %T', episodeOverrides: { season: '1' } })
      download.setAppendRandomId(true)
      expect(download.targetFilename).to.match(new RegExp(`^1 - Hello World \\(${uuidPattern}\\)\\.mp3$`))
    })

    it('appends the random id when the formatted filename falls back to the title', () => {
      const download = buildDownload({ filenameFormat: '%S' })
      download.setAppendRandomId(true)
      expect(download.targetFilename).to.match(new RegExp(`^Hello World \\(${uuidPattern}\\)\\.mp3$`))
    })

    it('removes the random id appendage when disabled again', () => {
      const download = buildDownload({ filenameFormat: '%T' })
      download.setAppendRandomId(true)
      download.setAppendRandomId(false)
      expect(download.targetFilename).to.equal('Hello World.mp3')
    })
  })
})
