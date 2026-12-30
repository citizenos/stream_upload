'use strict';

const { Upload } = require('@aws-sdk/lib-storage');
const { DeleteObjectCommand, S3Client } = require('@aws-sdk/client-s3');

const mime = require('mime-types');
const uuid = require('uuid');
const path = require('path');
const fs = require('fs');
const fsExt = require('fs-extra');

class ValidationError extends Error {
    constructor(message, type) {
        super(message);

        // assign the error class name in your custom error (as a shortcut)
        this.name = this.constructor.name;
        this.type = type;
        this.statusCode = 403;

        // capturing the stack trace keeps the reference to your error class
        Error.captureStackTrace(this, this.constructor);
    }
}

/**
 *
 * @param {object} options settings for upload
 * @returns {object} Instance of StreamUpload
 */
function StreamUpload(options) {

    const that = this;

    that.settings = {
        allowedExt: [],
        allowedTypes: [],
        baseFolder: '',
        storage: {}
    };
    that.size = 0;

    const __parseExtensions = function () {
        that.settings.allowedExt.forEach(function (ext) {
            const fileType = mime.lookup(ext);
            if (fileType) {
                that.settings.allowedTypes.push(fileType);
            }
        });
        that.settings.allowedTypes = [...new Set(that.settings.allowedTypes)];
    };

    const __setExtensions = function (extensions) {
        if (!Array.isArray(extensions)) {
            extensions = [extensions];
        }

        if (extensions.length) {
            that.settings.allowedExt = extensions;
            __parseExtensions();
        }

        return that.settings.allowedExt;
    };

    const __setTypes = function (types) {
        if (!Array.isArray(types)) {
            types = [types];
        }

        if (types.length) {
            that.settings.allowedTypes = [...new Set(that.settings.allowedTypes.concat(types))];
        }

        return that.settings.allowedTypes;
    };

    const __setBaseFolder = function (folder) {
        if (typeof folder === 'string') {
            that.settings.baseFolder = path.normalize(folder);
        }

        return that.settings.baseFolder;
    };

    const __setStorage = function (params) {
        if (params && typeof params === 'object' && !Array.isArray(params)) {
            that.settings.storage = params;
        }

        return that.settings.storage;
    };

    const __init = function (opts) {
        if (opts.extensions) {
            __setExtensions(opts.extensions);
        }
        if (opts.types) {
            __setTypes(opts.types);
        }
        __setBaseFolder(opts.baseFolder);
        __setStorage(opts.storage);
    };

    if (options) {
        __init(options);
    }

    const __matchesAllowedType = function (type) {
        if (!that.settings.allowedTypes || !that.settings.allowedTypes.length) {
            return true;
        }
        for (let i = 0; i < that.settings.allowedTypes.length; i++) {
            const allowed = that.settings.allowedTypes[i];
            if (allowed === type) {
                return true;
            }
            const pattern = allowed
                .replace(/(?<!\\)\+/g, '\\+')
                .replace(/(?<!\\)\.(?!\*)/g, '\\.');
            const exp = new RegExp(`^${pattern}$`);
            if (exp.test(type)) {
                return true;
            }
        }

        return false;
    };

    const __checkFileType = function (type, name) {
        if (typeof type !== 'string' || !type || typeof name !== 'string' || !name) {
            return false;
        }

        const ext = path.extname(name).toLowerCase();
        if (!ext) {
            return false;
        }

        const fileType = mime.lookup(ext);
        if (fileType) {
            if (fileType !== type) {
                return false;
            }
            return __matchesAllowedType(type);
        }

        if (!that.settings.allowedTypes || !that.settings.allowedTypes.length) {
            return false;
        }

        if (that.settings.allowedExt && that.settings.allowedExt.length) {
            const bareExt = ext.slice(1);
            const extAllowed = that.settings.allowedExt.some(
                (allowedExt) => String(allowedExt).replace(/^\./, '').toLowerCase() === bareExt
            );
            if (!extAllowed) {
                return false;
            }
        }

        return __matchesAllowedType(type);
    };

    const __createS3Client = function () {
        return new S3Client({
            credentials: {
                accessKeyId: that.settings.storage.accessKeyId,
                secretAccessKey: that.settings.storage.secretAccessKey
            },
            region: that.settings.storage.region
        });
    };

    const __uploadToS3 = async function (inputStream) {
        const s3Client = __createS3Client();
        const params = {
            Key: that.filename,
            Bucket: that.settings.storage.bucket,
            Body: inputStream,
            ACL: 'public-read'
        };
        const onData = (chunk) => {
            that.size += chunk.length;
        };
        inputStream.on('data', onData);
        try {
            const upload = new Upload({
                client: s3Client,
                params
            });
            const data = await upload.done();

            return {
                size: that.size,
                filename: data.Location
            };
        } finally {
            inputStream.off('data', onData);
        }
    };

    const __uploadToLocal = async function (inputStream) {
        // Make sure the output directory is there.
        await fsExt.ensureDir(path.dirname(that.filename));

        return new Promise((resolve, reject) => {
            const wr = fs.createWriteStream(that.filename);
            let settled = false;

            const onData = (chunk) => {
                that.size += chunk.length;
            };

            const cleanup = () => {
                inputStream.off('data', onData);
                inputStream.off('error', onInputError);
                wr.off('error', onWriteError);
                wr.off('finish', onFinish);
            };

            const onInputError = (err) => {
                if (settled) return;
                settled = true;
                cleanup();
                wr.destroy();
                if (err && typeof err === 'object') {
                    err._fromInputStream = true;
                }
                reject(err);
            };

            const onWriteError = (err) => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(err);
            };

            const onFinish = () => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve({
                    size: wr.bytesWritten || that.size,
                    filename: that.filename
                });
            };

            inputStream.on('data', onData);
            inputStream.on('error', onInputError);
            wr.on('error', onWriteError);
            wr.on('finish', onFinish);
            inputStream.pipe(wr);
        });
    };

    const __deletePartials = async function () {
        if (!that.filename) {
            return;
        }
        try {
            if (that.settings.storage.type && that.settings.storage.type.toLowerCase() === 's3') {
                const s3Client = __createS3Client();
                const deleteCommand = new DeleteObjectCommand({
                    Key: that.filename,
                    Bucket: that.settings.storage.bucket
                });
                await s3Client.send(deleteCommand);
            } else {
                await fs.promises.unlink(that.filename);
            }
        } catch (err) {
            if (err && err.code === 'ENOENT') {
                return;
            }
        }
    };

    const __emitOrThrow = function (stream, err) {
        if (stream && typeof stream.emit === 'function' && typeof stream.listenerCount === 'function' && stream.listenerCount('error') > 0) {
            stream.emit('error', err);
            return;
        }
        throw err;
    };

    const __upload = async function (stream, params) {
        params = params || {};
        that.size = 0;
        that.filename = params.filename || path.join(that.settings.baseFolder, uuid.v4());
        const isValid = __checkFileType(params.type, params.filename);
        if (isValid) {
            try {
                if (that.settings.storage.type && that.settings.storage.type.toLowerCase() === 's3') {
                    return await __uploadToS3(stream);
                } else {
                    return await __uploadToLocal(stream);
                }
            } catch (err) {
                if (err && err._fromInputStream) {
                    delete err._fromInputStream;
                    return;
                }
                return __emitOrThrow(stream, err);
            }
        } else {
            return __emitOrThrow(stream, new ValidationError('File type ' + params.type + ' is invalid', 'fileType'));
        }
    };

    return {
        upload: __upload,
        settings: that.settings,
        init: __init,
        setExtensions: __setExtensions,
        setTypes: __setTypes,
        setStorage: __setStorage,
        checkFileType: __checkFileType,
        deletePartials: __deletePartials
    };
}

StreamUpload.ValidationError = ValidationError;

module.exports = StreamUpload;
