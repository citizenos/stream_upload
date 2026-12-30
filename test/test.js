'use strict';

const { describe, it, before } = require('node:test');
const fs = require('fs');
const assert = require('assert');
const StreamUpload = require('../');
const path = require('path');

describe('Upload streams', { timeout: 10000 }, function () {
    let streamUpload;

    const cleanupFile = function (filePath) {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
    };

    before(function () {
        streamUpload = new StreamUpload({
            extensions: ['txt', 'pdf'],
            types: [],
            baseFolder: 'test',
            storage: {}
        });
    });

    it('Upload to local', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.txt');
        const fileParams = fs.statSync(srcPath);
        const file = fs.createReadStream(srcPath);
        const filename = 'test/testRes.txt';

        try {
            const data = await streamUpload.upload(file, {
                size: fileParams.size,
                type: 'text/plain',
                filename
            });

            assert.strictEqual(data.filename, filename);
            assert.strictEqual(data.size, fileParams.size);
            assert.ok(data.size > 0);
            assert.strictEqual(fs.readFileSync(filename, 'utf8'), fs.readFileSync(srcPath, 'utf8'));
        } finally {
            cleanupFile(filename);
        }
    });

    it('Upload to local pdf', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.pdf');
        const fileParams = fs.statSync(srcPath);
        const file = fs.createReadStream(srcPath);
        const filename = 'test/testRes.pdf';

        try {
            const data = await streamUpload.upload(file, {
                size: fileParams.size,
                type: 'application/pdf',
                filename
            });

            assert.strictEqual(data.filename, filename);
            assert.strictEqual(data.size, fileParams.size);
            assert.ok(data.size > 0);
        } finally {
            cleanupFile(filename);
        }
    });

    it('Upload to local type mismatch error pdf to txt', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.pdf');
        const fileParams = fs.statSync(srcPath);
        const file = fs.createReadStream(srcPath);
        const filename = 'test/testRes.pdf';

        try {
            await assert.rejects(
                () => streamUpload.upload(file, {
                    size: fileParams.size,
                    type: 'text/plain',
                    filename
                }),
                (err) => {
                    assert.ok(err instanceof StreamUpload.ValidationError);
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.type, 'fileType');
                    assert.match(err.message, /File type text\/plain is invalid/);
                    return true;
                }
            );
            assert.strictEqual(fs.existsSync(filename), false);
        } finally {
            file.destroy();
            cleanupFile(filename);
        }
    });

    it('Upload to local type mismatch error .exe', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.exe');
        const fileParams = fs.statSync(srcPath);
        const file = fs.createReadStream(srcPath);
        const filename = 'test/testRes.exe';

        try {
            await assert.rejects(
                () => streamUpload.upload(file, {
                    size: fileParams.size,
                    type: 'text/plain',
                    filename
                }),
                (err) => {
                    assert.ok(err instanceof StreamUpload.ValidationError);
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.type, 'fileType');
                    assert.match(err.message, /File type text\/plain is invalid/);
                    return true;
                }
            );
            assert.strictEqual(fs.existsSync(filename), false);
        } finally {
            file.destroy();
            cleanupFile(filename);
        }
    });

    it('Upload to local type not allowed .exe', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.exe');
        const fileParams = fs.statSync(srcPath);
        const file = fs.createReadStream(srcPath);
        const filename = 'test/testRes.exe';

        try {
            await assert.rejects(
                () => streamUpload.upload(file, {
                    size: fileParams.size,
                    type: 'application/x-msdos-program',
                    filename
                }),
                (err) => {
                    assert.ok(err instanceof StreamUpload.ValidationError);
                    assert.strictEqual(err.statusCode, 403);
                    assert.strictEqual(err.type, 'fileType');
                    assert.match(err.message, /File type application\/x-msdos-program is invalid/);
                    return true;
                }
            );
            assert.strictEqual(fs.existsSync(filename), false);
        } finally {
            file.destroy();
            cleanupFile(filename);
        }
    });

    it('Rejects cleanly when filename or type is missing', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.txt');
        const file = fs.createReadStream(srcPath);
        const file2 = fs.createReadStream(srcPath);

        try {
            await assert.rejects(
                () => streamUpload.upload(file, { type: 'text/plain' }),
                (err) => err instanceof StreamUpload.ValidationError && err.statusCode === 403 && err.type === 'fileType'
            );
            await assert.rejects(
                () => streamUpload.upload(file2, { filename: 'test/noType.txt' }),
                (err) => err instanceof StreamUpload.ValidationError && err.statusCode === 403 && err.type === 'fileType'
            );
        } finally {
            file.destroy();
            file2.destroy();
        }
    });

    it('Deduplicates allowedTypes in setExtensions and setTypes', function () {
        const uploader = new StreamUpload({
            extensions: ['txt', 'txt', 'pdf'],
            types: ['text/plain', 'image/.*', 'image/.*']
        });

        assert.deepStrictEqual(uploader.settings.allowedTypes, [
            'text/plain',
            'application/pdf',
            'image/.*'
        ]);
    });

    it('Validates multi-dot, pre-escaped regex, anchored, and wildcard MIME types', function () {
        const uploader = new StreamUpload({
            extensions: ['txt', 'docx'],
            types: ['application/vnd\\.etsi\\.asic-e\\+zip', 'image/.*']
        });

        assert.strictEqual(
            uploader.checkFileType(
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'report.docx'
            ),
            true
        );
        assert.strictEqual(uploader.checkFileType('image/png', 'photo.png'), true);
        assert.strictEqual(uploader.checkFileType('text/plain', 'note.txt'), true);
        assert.strictEqual(uploader.checkFileType('application/x-msdos-program', 'evil.exe'), false);
        assert.strictEqual(uploader.checkFileType('evil/text/plain', 'note.txt'), false);

        const exactOnly = new StreamUpload({
            extensions: [],
            types: ['text/plain']
        });
        assert.strictEqual(exactOnly.checkFileType('text/plain', 'note.txt'), true);
        assert.strictEqual(exactOnly.checkFileType('text/html', 'page.html'), false);

        const escapedOnly = new StreamUpload({
            extensions: ['asice'],
            types: ['application/vnd\\.etsi\\.asic-e\\+zip']
        });
        assert.strictEqual(
            escapedOnly.checkFileType('application/vnd.etsi.asic-e+zip', 'container.asice'),
            true
        );
        assert.strictEqual(
            escapedOnly.checkFileType('application/vnd.etsi.asic-e+zip', 'evil.unknown'),
            false
        );
        assert.strictEqual(
            escapedOnly.checkFileType('application/vndXetsiXasic-e+zip', 'container.asice'),
            false
        );
    });

    it('Emits ValidationError on stream when error listener is attached without rejecting promise', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.exe');
        const file = fs.createReadStream(srcPath);
        let emittedError = null;

        const errorPromise = new Promise((resolve) => {
            file.on('error', (err) => {
                emittedError = err;
                resolve(err);
            });
        });

        try {
            const result = await streamUpload.upload(file, {
                type: 'application/x-msdos-program',
                filename: 'test/testRes.exe'
            });
            await errorPromise;

            assert.strictEqual(result, undefined);
            assert.ok(emittedError instanceof StreamUpload.ValidationError);
            assert.strictEqual(emittedError.statusCode, 403);
            assert.strictEqual(emittedError.type, 'fileType');
        } finally {
            file.destroy();
        }
    });

    it('deletePartials removes local file and ignores ENOENT', async function () {
        const srcPath = path.join(__dirname, '/testfiles/test.txt');
        const file = fs.createReadStream(srcPath);
        const filename = 'test/testPartial.txt';

        try {
            await streamUpload.upload(file, { type: 'text/plain', filename });
            assert.strictEqual(fs.existsSync(filename), true);

            await streamUpload.deletePartials();
            assert.strictEqual(fs.existsSync(filename), false);

            // Second call should ignore ENOENT cleanly
            await streamUpload.deletePartials();
        } finally {
            cleanupFile(filename);
        }
    });
});
