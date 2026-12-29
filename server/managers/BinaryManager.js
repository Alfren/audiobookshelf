const child_process = require('child_process')
const { promisify } = require('util')
const exec = promisify(child_process.exec)
const execFile = promisify(child_process.execFile)
const crypto = require('crypto')
const os = require('os')
const axios = require('axios')
const path = require('path')
const which = require('../libs/which')
const fs = require('../libs/fsExtra')
const Logger = require('../Logger')
const fileUtils = require('../utils/fileUtils')
const StreamZip = require('../libs/nodeStreamZip')

class ZippedAssetDownloader {
  constructor() {
    this.assetCache = {}
  }

  getReleaseUrl(releaseTag) {
    throw new Error('Not implemented')
  }

  extractAssetUrl(assets, assetName) {
    throw new Error('Not implemented')
  }

  getAssetName(binaryName, releaseTag) {
    throw new Error('Not implemented')
  }

  getAssetFileName(binaryName) {
    throw new Error('Not implemented')
  }

  async getAssetUrl(releaseTag, assetName) {
    // Check if the assets information is already cached for the release tag
    if (this.assetCache[releaseTag]) {
      Logger.debug(`[ZippedAssetDownloader] release ${releaseTag}: assets found in cache.`)
    } else {
      // Get the release information
      const releaseUrl = this.getReleaseUrl(releaseTag)
      const releaseResponse = await axios.get(releaseUrl, { headers: { 'User-Agent': 'axios' } })

      // Cache the assets information for the release tag
      this.assetCache[releaseTag] = releaseResponse.data
      Logger.debug(`[ZippedAssetDownloader] release ${releaseTag}: assets fetched from API.`)
    }

    const assets = this.assetCache[releaseTag]
    const assetUrl = this.extractAssetUrl(assets, assetName)

    return assetUrl
  }

  async downloadAsset(assetUrl, destDir) {
    const archivePath = path.join(destDir, assetUrl.endsWith('.tar.xz') ? 'temp.tar.xz' : 'temp.zip')
    const writer = fs.createWriteStream(archivePath)

    const assetResponse = await axios({ url: assetUrl, responseType: 'stream' })

    assetResponse.data.pipe(writer)

    await new Promise((resolve, reject) => {
      writer.on('finish', () => {
        Logger.debug(`[ZippedAssetDownloader] Downloaded asset ${assetUrl} to ${archivePath}`)
        resolve()
      })
      writer.on('error', (err) => {
        Logger.error(`[ZippedAssetDownloader] Error downloading asset ${assetUrl}: ${err.message}`)
        reject(err)
      })
    })

    return archivePath
  }

  async extractFiles(zipPath, filesToExtract, destDir) {
    const zip = new StreamZip.async({ file: zipPath })

    try {
      for (const file of filesToExtract) {
        const outputPath = path.join(destDir, file.outputFileName)
        if (!(await zip.entry(file.pathInsideZip))) {
          Logger.error(`[ZippedAssetDownloader] File ${file.pathInsideZip} not found in zip file ${zipPath}`)
          continue
        }
        await zip.extract(file.pathInsideZip, outputPath)
        Logger.debug(`[ZippedAssetDownloader] Extracted file ${file.pathInsideZip} to ${outputPath}`)

        // Set executable permission for Linux
        if (process.platform !== 'win32') {
          await fs.chmod(outputPath, 0o755)
        }
      }
    } catch (error) {
      Logger.error('[ZippedAssetDownloader] Error extracting files:', error)
      throw error
    } finally {
      await zip.close()
    }
  }

  async downloadAndExtractFiles(releaseTag, assetName, filesToExtract, destDir) {
    let archivePath
    try {
      await fs.ensureDir(destDir)
      const assetUrl = await this.getAssetUrl(releaseTag, assetName)
      archivePath = await this.downloadAsset(assetUrl, destDir)
      await this.verifyAssetChecksum(archivePath, assetUrl)
      await this.extractFiles(archivePath, filesToExtract, destDir)
    } catch (error) {
      Logger.error(`[ZippedAssetDownloader] Error downloading or extracting files: ${error.message}`)
    } finally {
      if (archivePath) await fs.remove(archivePath)
    }
  }

  /**
   * Verify the integrity of a downloaded asset. No-op by default.
   * Subclasses can override this to check published checksums.
   *
   * @param {string} archivePath
   * @param {string} assetUrl
   */
  async verifyAssetChecksum(archivePath, assetUrl) {
    // no-op
  }

  async downloadBinary(binaryName, releaseTag, destDir) {
    const assetName = this.getAssetName(binaryName, releaseTag)
    const fileName = this.getAssetFileName(binaryName)
    const filesToExtract = [{ pathInsideZip: fileName, outputFileName: fileName }]

    await this.downloadAndExtractFiles(releaseTag, assetName, filesToExtract, destDir)
  }
}

/**
 * Downloader for the static ffmpeg/ffprobe builds published by BtbN/FFmpeg-Builds
 * (https://github.com/BtbN/FFmpeg-Builds). Linux assets are .tar.xz archives and
 * Windows assets are .zip archives, both containing a top-level directory with the
 * binaries in bin/. No macOS builds are published, so macOS users must provide
 * their own binaries via FFMPEG_PATH/FFPROBE_PATH (or an ffmpeg on their PATH).
 */
class BtbNFFmpegDownloader extends ZippedAssetDownloader {
  constructor() {
    super()
    this.releaseTag = 'latest'
  }

  /**
   * Map the current platform/arch to a BtbN/FFmpeg-Builds platform key
   *
   * @returns {string|null} Platform key or null if unsupported
   */
  getPlatformKey() {
    const platform = process.platform
    const arch = process.arch

    if (platform === 'linux') {
      if (arch === 'x64') return 'linux64'
      if (arch === 'arm64') return 'linuxarm64'
    } else if (platform === 'win32') {
      if (arch === 'x64') return 'win64'
      if (arch === 'arm64') return 'winarm64'
    }

    return null
  }

  getAssetName(binaryName, version) {
    const platformKey = this.getPlatformKey()
    if (!platformKey) {
      throw new Error(`[BtbNFFmpegDownloader] No prebuilt ffmpeg ${version} binaries for ${process.platform}-${process.arch}. Please install ffmpeg ${version} or later manually or set the FFMPEG_PATH and FFPROBE_PATH environment variables.`)
    }

    const extension = process.platform === 'win32' ? 'zip' : 'tar.xz'
    return `ffmpeg-n${version}-latest-${platformKey}-gpl-${version}.${extension}`
  }

  async getAssetUrl(releaseTag, assetName) {
    return `https://github.com/BtbN/FFmpeg-Builds/releases/download/${this.releaseTag}/${assetName}`
  }

  getAssetFileName(binaryName) {
    return process.platform === 'win32' ? `${binaryName}.exe` : binaryName
  }

  async downloadBinary(binaryName, version, destDir) {
    const assetName = this.getAssetName(binaryName, version)
    const archiveDir = assetName.replace(/\.(tar\.xz|zip)$/, '')
    const fileName = this.getAssetFileName(binaryName)
    const filesToExtract = [
      {
        pathInsideZip: `${archiveDir}/bin/${fileName}`,
        outputFileName: fileName,
      },
    ]

    await this.downloadAndExtractFiles(version, assetName, filesToExtract, destDir)
  }

  async extractFiles(archivePath, filesToExtract, destDir) {
    if (archivePath.endsWith('.tar.xz')) {
      return this.extractTarXzFiles(archivePath, filesToExtract, destDir)
    }
    return super.extractFiles(archivePath, filesToExtract, destDir)
  }

  /**
   * Extract files from a .tar.xz archive using the system tar binary.
   * BtbN archives are compressed with a 256MB LZMA dictionary, which pure
   * JavaScript xz decoders cannot handle, so shelling out to tar is required.
   *
   * @param {string} archivePath
   * @param {{ pathInsideZip: string, outputFileName: string }[]} filesToExtract
   * @param {string} destDir
   */
  async extractTarXzFiles(archivePath, filesToExtract, destDir) {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'abs-ffmpeg-'))
    try {
      for (const file of filesToExtract) {
        await execFile('tar', ['-xJf', archivePath, '-C', tempDir, file.pathInsideZip])
        const extractedPath = path.join(tempDir, file.pathInsideZip)
        const outputPath = path.join(destDir, file.outputFileName)
        await fs.move(extractedPath, outputPath, { clobber: true })
        Logger.debug(`[BtbNFFmpegDownloader] Extracted file ${file.pathInsideZip} to ${outputPath}`)

        // Set executable permission for Linux
        if (process.platform !== 'win32') {
          await fs.chmod(outputPath, 0o755)
        }
      }
    } finally {
      await fs.remove(tempDir)
    }
  }

  /**
   * Verify a downloaded asset against the checksums.sha256 file published
   * alongside the release assets.
   *
   * @param {string} archivePath
   * @param {string} assetUrl
   */
  async verifyAssetChecksum(archivePath, assetUrl) {
    const assetName = assetUrl.split('/').pop()
    const checksumsUrl = `https://github.com/BtbN/FFmpeg-Builds/releases/download/${this.releaseTag}/checksums.sha256`

    const checksumsResponse = await axios.get(checksumsUrl, { headers: { 'User-Agent': 'axios' } })
    const checksumLines = String(checksumsResponse.data).split('\n')
    const checksumLine = checksumLines.find((line) => {
      const parts = line.trim().split(/\s+/)
      return parts.length >= 2 && parts[parts.length - 1] === assetName
    })
    if (!checksumLine) {
      throw new Error(`[BtbNFFmpegDownloader] No checksum entry found for ${assetName} in ${checksumsUrl}`)
    }
    const expectedChecksum = checksumLine.trim().split(/\s+/)[0]

    const actualChecksum = await this.sha256File(archivePath)
    if (actualChecksum !== expectedChecksum) {
      throw new Error(`[BtbNFFmpegDownloader] Checksum mismatch for ${assetName}: expected ${expectedChecksum}, got ${actualChecksum}`)
    }
    Logger.debug(`[BtbNFFmpegDownloader] Checksum verified for ${assetName}`)
  }

  /**
   * @param {string} filePath
   * @returns {Promise<string>} Hex-encoded SHA-256 digest of the file
   */
  sha256File(filePath) {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256')
      const stream = fs.createReadStream(filePath)
      stream.on('error', reject)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('end', () => resolve(hash.digest('hex')))
    })
  }
}

class NunicodeDownloader extends ZippedAssetDownloader {
  constructor() {
    super()
    this.platformSuffix = this.getPlatformSuffix()
  }

  getPlatformSuffix() {
    const platform = process.platform
    const arch = process.arch

    if (platform === 'win32' && arch === 'x64') {
      return 'win-x64'
    } else if (platform === 'darwin' && (arch === 'x64' || arch === 'arm64')) {
      return 'osx-arm64'
    } else if (platform === 'linux' && arch === 'x64') {
      return 'linux-x64'
    } else if (platform === 'linux' && arch === 'arm64') {
      return 'linux-arm64'
    }

    return null
  }

  async getAssetUrl(releaseTag, assetName) {
    return `https://github.com/mikiher/nunicode-sqlite/releases/download/v${releaseTag}/${assetName}`
  }

  getAssetName(binaryName, releaseTag) {
    if (!this.platformSuffix) {
      throw new Error(`[NunicodeDownloader] Platform ${process.platform}-${process.arch} not supported`)
    }
    return `${binaryName}-${this.platformSuffix}.zip`
  }

  getAssetFileName(binaryName) {
    if (process.platform === 'win32') {
      return `${binaryName}.dll`
    } else if (process.platform === 'darwin') {
      return `${binaryName}.dylib`
    } else if (process.platform === 'linux') {
      return `${binaryName}.so`
    }

    throw new Error(`[NunicodeDownloader] Platform ${process.platform} not supported`)
  }
}

class Binary {
  constructor(name, type, envVariable, validVersions, source, required = true) {
    if (!name) throw new Error('Binary name is required')
    this.name = name
    if (!type) throw new Error('Binary type is required')
    this.type = type
    if (!envVariable) throw new Error('Binary environment variable name is required')
    this.envVariable = envVariable
    if (!validVersions || !validVersions.length) throw new Error(`No valid versions specified for ${type} ${name}. At least one version is required.`)
    this.validVersions = validVersions
    if (!source || !(source instanceof ZippedAssetDownloader)) throw new Error('Binary source is required, and must be an instance of ZippedAssetDownloader')
    this.source = source
    this.fileName = this.getFileName()
    this.required = required
    this.exec = exec
  }

  async find(mainInstallDir, altInstallDir) {
    // 1. check path specified in environment variable
    const defaultPath = process.env[this.envVariable]
    if (await this.isGood(defaultPath)) return defaultPath
    // 2. find the first instance of the binary in the PATH environment variable
    if (this.type === 'executable') {
      const whichPath = which.sync(this.fileName, { nothrow: true })
      if (await this.isGood(whichPath)) return whichPath
    }
    // 3. check main install path (binary root dir)
    const mainInstallPath = path.join(mainInstallDir, this.fileName)
    if (await this.isGood(mainInstallPath)) return mainInstallPath
    // 4. check alt install path (/config)
    const altInstallPath = path.join(altInstallDir, this.fileName)
    if (await this.isGood(altInstallPath)) return altInstallPath
    return null
  }

  getFileName() {
    const platform = process.platform

    if (this.type === 'executable') {
      return this.name + (platform == 'win32' ? '.exe' : '')
    } else if (this.type === 'library') {
      return this.name + (platform == 'win32' ? '.dll' : platform == 'darwin' ? '.dylib' : '.so')
    } else {
      return this.name
    }
  }

  async isLibraryVersionValid(libraryPath) {
    try {
      const versionFilePath = libraryPath + '.ver'
      if (!(await fs.pathExists(versionFilePath))) return false
      const version = (await fs.readFile(versionFilePath, 'utf8')).trim()
      return this.validVersions.some((validVersion) => version.startsWith(validVersion))
    } catch (err) {
      Logger.error(`[Binary] Failed to check version of ${libraryPath}`, err)
      return false
    }
  }

  async isExecutableVersionValid(executablePath) {
    try {
      const { stdout } = await this.exec('"' + executablePath + '"' + ' -version')
      // BtbN release-branch builds report a version like "n8.1.4-54-g...", hence the optional "n" prefix
      const version = stdout.match(/version\s+n?([\d\.]+)/)?.[1]
      if (!version) return false
      return this.validVersions.some((validVersion) => version.startsWith(validVersion))
    } catch (err) {
      Logger.error(`[Binary] Failed to check version of ${executablePath}`, err)
      return false
    }
  }

  async isGood(binaryPath) {
    try {
      if (!binaryPath || !(await fs.pathExists(binaryPath))) return false
      if (this.type === 'library') return await this.isLibraryVersionValid(binaryPath)
      else if (this.type === 'executable') return await this.isExecutableVersionValid(binaryPath)
      else return true
    } catch (err) {
      Logger.error(`[Binary] Failed to check ${this.type} ${this.name} at ${binaryPath}`, err)
      return false
    }
  }

  async download(destination) {
    const version = this.validVersions[0]
    try {
      await this.source.downloadBinary(this.name, version, destination)
      // if it's a library, write the version string to a file
      if (this.type === 'library') {
        const libraryPath = path.join(destination, this.fileName)
        await fs.writeFile(libraryPath + '.ver', version)
      }
    } catch (err) {
      Logger.error(`[Binary] Failed to download ${this.type} ${this.name} version ${version} to ${destination}`, err)
    }
  }
}

const btbnFFmpeg = new BtbNFFmpegDownloader()
const nunicode = new NunicodeDownloader()

class BinaryManager {
  defaultRequiredBinaries = [
    new Binary('ffmpeg', 'executable', 'FFMPEG_PATH', ['8.1'], btbnFFmpeg), // ffmpeg executable
    new Binary('ffprobe', 'executable', 'FFPROBE_PATH', ['8.1'], btbnFFmpeg), // ffprobe executable
    new Binary('libnusqlite3', 'library', 'NUSQLITE3_PATH', ['1.2'], nunicode, false) // nunicode sqlite3 extension
  ]

  constructor(requiredBinaries = this.defaultRequiredBinaries) {
    this.requiredBinaries = requiredBinaries
    this.mainInstallDir = process.pkg ? path.dirname(process.execPath) : global.appRoot
    this.altInstallDir = global.ConfigPath
    this.initialized = false
  }

  async init() {
    // Optional skip binaries check
    if (process.env.SKIP_BINARIES_CHECK === '1') {
      for (const binary of this.requiredBinaries) {
        if (!process.env[binary.envVariable] && binary.required) {
          await Logger.fatal(`[BinaryManager] Environment variable ${binary.envVariable} must be set`)
          process.exit(1)
        }
      }
      Logger.info('[BinaryManager] Skipping check for binaries')
      return
    }

    if (this.initialized) return

    const missingBinaries = await this.findRequiredBinaries()
    if (missingBinaries.length == 0) return
    await this.removeOldBinaries(missingBinaries)
    await this.install(missingBinaries)
    const missingBinariesAfterInstall = await this.findRequiredBinaries()
    const missingRequiredBinryNames = missingBinariesAfterInstall.filter((binary) => binary.required).map((binary) => binary.name)
    if (missingRequiredBinryNames.length) {
      Logger.error(`[BinaryManager] Failed to find or install required binaries: ${missingRequiredBinryNames.join(', ')}`)
      process.exit(1)
    }
    this.initialized = true
  }

  /**
   * Remove binary
   *
   * @param {string} destination
   * @param {Binary} binary
   */
  async removeBinary(destination, binary) {
    const binaryPath = path.join(destination, binary.fileName)
    try {
      if (await fs.pathExists(binaryPath)) {
        Logger.debug(`[BinaryManager] Removing binary: ${binaryPath}`)
        await fs.remove(binaryPath)
      }
    } catch (err) {
      Logger.error(`[BinaryManager] Error removing binary: ${binaryPath}`)
    }
  }

  /**
   * Remove old binaries
   *
   * @param {Binary[]} binaries
   */
  async removeOldBinaries(binaries) {
    for (const binary of binaries) {
      await this.removeBinary(this.mainInstallDir, binary)
      await this.removeBinary(this.altInstallDir, binary)
    }
  }

  /**
   * Find required binaries and return array of binary names that are missing
   *
   * @returns {Promise<Binary[]>} Array of missing binaries
   */
  async findRequiredBinaries() {
    const missingBinaries = []
    for (const binary of this.requiredBinaries) {
      const binaryPath = await binary.find(this.mainInstallDir, this.altInstallDir)
      if (binaryPath) {
        Logger.info(`[BinaryManager] Found valid ${binary.type} ${binary.name} at ${binaryPath}`)
        if (process.env[binary.envVariable] !== binaryPath) {
          Logger.info(`[BinaryManager] Updating process.env.${binary.envVariable}`)
          process.env[binary.envVariable] = binaryPath
        }
      } else {
        Logger.info(`[BinaryManager] ${binary.name} not found or not a valid version`)
        missingBinaries.push(binary)
      }
    }
    return missingBinaries
  }

  /**
   * Install missing binaries
   *
   * @param {Binary[]} binaries
   */
  async install(binaries) {
    if (!binaries.length) return
    Logger.info(`[BinaryManager] Installing binaries: ${binaries.map((binary) => binary.name).join(', ')}`)
    let destination = (await fileUtils.isWritable(this.mainInstallDir)) ? this.mainInstallDir : this.altInstallDir
    for (const binary of binaries) {
      await binary.download(destination)
    }
    Logger.info(`[BinaryManager] Binaries installed to ${destination}`)
  }
}

module.exports = BinaryManager
module.exports.Binary = Binary // for testing
module.exports.btbnFFmpeg = btbnFFmpeg // for testing
module.exports.nunicode = nunicode // for testing
