// Stand-ins for Google's Draco decoder (draco_wasm_wrapper.js) and Binomial's Basis transcoder (basis_transcoder.js):
// classic scripts that define the same globals, factories and calls ather3d/gltf's decoder helpers use, so tests run
// those helpers (in the browser check, in workers) without the real WebAssembly. "Draco" data here is JSON:
// { mesh: boolean, points, faces?: number[], attributes: { [uniqueId]: number[] } }. "Basis" output fills each mip
// level with (level + 1) and the target format's number.
(function (self) {
	self.fakeDecoderCalls = 0;
	function factory(make) {
		return function (config) {
			var heap = new ArrayBuffer(1 << 20);
			var top = 8;
			var m = make(heap);
			m.HEAPF32 = new Float32Array(heap);
			m._malloc = function (n) {
				var at = top;
				top += (n + 7) & ~7;
				return at;
			};
			m._free = function () {};
			m.destroy = function () {};
			m.wasmBytes = config && config.wasmBinary ? config.wasmBinary.byteLength : 0;
			if (config && config.onModuleLoaded) {
				m.then = function () {};
				setTimeout(function () { config.onModuleLoaded(m); }, 0);
			}
			return Promise.resolve(m);
		};
	}
	var parse = function (data) { return JSON.parse(new TextDecoder().decode(data)); };
	self.DracoDecoderModule = factory(function (heap) {
		var m = { DT_FLOAT32: 9, DT_INT8: 1, DT_UINT8: 2, DT_INT16: 3, DT_UINT16: 4, DT_UINT32: 6, TRIANGULAR_MESH: 1, POINT_CLOUD: 0 };
		var arrays = { 9: Float32Array, 1: Int8Array, 2: Uint8Array, 3: Int16Array, 4: Uint16Array, 6: Uint32Array };
		function Geometry() { this.ptr = 0; }
		Geometry.prototype.num_points = function () { return this.src.points; };
		Geometry.prototype.num_faces = function () { return this.src.faces.length / 3; };
		m.Mesh = Geometry;
		m.PointCloud = Geometry;
		m.Decoder = function () {};
		m.Decoder.prototype.GetEncodedGeometryType = function (data) { return parse(data).mesh ? 1 : 0; };
		var decode = function (data, g) {
			self.fakeDecoderCalls++;
			g.src = parse(data);
			g.ptr = 1;
			return { ok: function () { return true; }, error_msg: function () { return ''; } };
		};
		m.Decoder.prototype.DecodeArrayToMesh = function (data, n, g) { return decode(data, g); };
		m.Decoder.prototype.DecodeArrayToPointCloud = function (data, n, g) { return decode(data, g); };
		m.Decoder.prototype.GetAttributeByUniqueId = function (g, id) { return { ptr: g.src.attributes[id] ? 1 : 0, id: id }; };
		m.Decoder.prototype.GetAttributeDataArrayForAllPoints = function (g, a, type, bytes, ptr) {
			new arrays[type](heap, ptr, bytes / arrays[type].BYTES_PER_ELEMENT).set(g.src.attributes[a.id]);
			return true;
		};
		m.Decoder.prototype.GetTrianglesUInt32Array = function (g, bytes, ptr) {
			new Uint32Array(heap, ptr, bytes / 4).set(g.src.faces);
			return true;
		};
		return m;
	});
	self.BASIS = factory(function () {
		var m = { initialized: false };
		m.initializeBasis = function () { m.initialized = true; };
		m.KTX2File = function (data) {
			this.width = new DataView(data.buffer, data.byteOffset).getUint32(20, true);
		};
		m.KTX2File.prototype.isValid = function () { return m.initialized; };
		m.KTX2File.prototype.startTranscoding = function () { return true; };
		m.KTX2File.prototype.getImageTranscodedSizeInBytes = function (level, layer, face, format) {
			var w = Math.max(1, this.width >> level);
			return format === 13 ? w * w * 4 : Math.ceil(w / 4) * Math.ceil(w / 4) * 16;
		};
		m.KTX2File.prototype.transcodeImage = function (dst, level, layer, face, format) {
			self.fakeDecoderCalls++;
			for (var i = 0; i < dst.length; i += 2) (dst[i] = level + 1), (dst[i + 1] = format);
			return true;
		};
		m.KTX2File.prototype.close = function () {};
		m.KTX2File.prototype.delete = function () {};
		return m;
	});
})(typeof self !== 'undefined' ? self : globalThis);
