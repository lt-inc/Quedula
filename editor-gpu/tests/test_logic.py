"""Pure-logic tests (no GPU/torch needed). Run: python3 -m unittest discover -s tests -v"""
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import ffutil  # noqa: E402
from client import BEClient, JobCancelled  # noqa: E402
from ops import captions, specs  # noqa: E402
from ops.captions import Word  # noqa: E402


class SpecTests(unittest.TestCase):
    def test_hex_and_bg(self):
        self.assertEqual(specs.parse_hex("#00b140"), (0, 177, 64))
        self.assertEqual(specs.parse_hex("ffffff"), (255, 255, 255))
        self.assertEqual(specs.parse_hex("zzz"), (0, 177, 64))
        self.assertEqual(specs.parse_remove_bg({"background": {"kind": "blur", "radius": 999}}),
                         {"kind": "blur", "radius": 60})
        self.assertEqual(specs.parse_remove_bg({})["kind"], "color")

    def test_video_background_needs_a_downloaded_path(self):
        self.assertEqual(specs.parse_remove_bg({"background": {"kind": "video", "path": "/w/bg.mp4"}}),
                         {"kind": "video", "path": "/w/bg.mp4", "x": 0.5, "y": 0.5, "zoom": 1})
        g = specs.parse_remove_bg({"background": {"kind": "video", "path": "p", "x": -1, "y": 7, "zoom": 99}})
        self.assertEqual((g["x"], g["y"], g["zoom"]), (0, 1, 4))
        with self.assertRaises(ValueError):
            specs.parse_remove_bg({"background": {"kind": "video", "key": "videos/a.mp4"}})

    def test_glow_clamped_and_defaults(self):
        g = specs.parse_glow({"color": "nope", "intensity": 9, "size": -5})
        self.assertEqual(g["color"], (255, 180, 60))  # default golden
        self.assertEqual((g["intensity"], g["size"]), (1.0, 2.0))
        self.assertEqual(specs.parse_glow({})["size"], 18)
        self.assertEqual(specs.parse_glow({"color": "#00ff00"})["color"], (0, 255, 0))
        self.assertEqual(specs.steps_for({"captions": {}, "glow": {}, "remove_bg": {}}),
                         ["remove_bg", "glow", "captions"])

    def test_relight_and_captions(self):
        r = specs.parse_relight({"direction": "up", "intensity": 5, "warmth": "x"})
        self.assertEqual(r, {"direction": "front", "intensity": 1, "warmth": 0})
        self.assertEqual(specs.parse_captions({"style": "nope", "language": "RU"}),
                         {"style": "bold", "language": "ru"})
        self.assertEqual(specs.parse_captions({"language": "../x"})["language"], "auto")

    def test_steps_order_and_windows(self):
        ai = {"captions": {}, "remove_bg": {}, "other": {}}
        self.assertEqual(specs.steps_for(ai), ["remove_bg", "captions"])
        self.assertEqual(specs.steps_for({"relight": None}), [])
        w = specs.progress_windows(["remove_bg", "relight", "captions"])
        self.assertAlmostEqual(w["remove_bg"][0], 0.02)
        self.assertAlmostEqual(w["captions"][1], 0.96)
        self.assertAlmostEqual(w["remove_bg"][1], w["relight"][0])


class GeometryTests(unittest.TestCase):
    def test_downsample_ratio(self):
        self.assertEqual(ffutil.downsample_ratio(320, 240), 1.0)
        self.assertEqual(ffutil.downsample_ratio(1080, 1920), 0.267)
        self.assertEqual(ffutil.downsample_ratio(3840, 2160), 0.133)
        self.assertGreaterEqual(ffutil.downsample_ratio(20000, 100), 0.1)

    def test_depth_size_multiple_of_14(self):
        from ops import relight
        for w, h in [(1080, 1920), (1920, 1080), (720, 1280), (100, 50)]:
            hh, ww = relight.depth_input_size(w, h)
            self.assertEqual(hh % 14, 0)
            self.assertEqual(ww % 14, 0)
        hh, ww = relight.depth_input_size(1080, 1920)
        self.assertGreater(hh, ww)

    def test_light_vectors_unit(self):
        from ops import relight
        for d in relight.LIGHT_DIRS:
            x, y, z = relight.light_vector(d)
            self.assertAlmostEqual(x * x + y * y + z * z, 1.0)
        self.assertLess(relight.light_vector("left")[0], 0)
        self.assertLess(relight.light_vector("top")[1], 0)

    def test_throttle(self):
        calls, t = [], [0.0]
        th = ffutil.Throttle(lambda p, m: calls.append(p), interval=1.0, clock=lambda: t[0])
        th(10, "a")
        th(11, "a")                 # too soon
        t[0] = 2.0
        th(11, "a")
        th(11, "a")                 # same percent
        th(50, "a", force=True)
        self.assertEqual(calls, [10, 11, 50])


def words(spec):
    return [Word(s, e, t) for s, e, t in spec]


class CaptionTests(unittest.TestCase):
    def test_grouping(self):
        ws = words([(0, .3, "Hello"), (.3, .6, "there"), (.6, .9, "my"), (.9, 1.2, "friend."),
                    (1.3, 1.6, "How"), (1.6, 1.9, "are"), (1.9, 2.2, "you"), (2.2, 2.5, "today")])
        g = captions.group_words(ws, max_words=3)
        sizes = [len(x.words) for x in g]
        self.assertTrue(all(1 <= s <= 4 for s in sizes), sizes)
        self.assertEqual(sizes[0], 3)
        # sentence end splits: "friend." starts a lone word -> merged back is only if no end punctuation
        self.assertEqual("".join(w.text for x in g for w in x.words), "".join(w.text for w in ws))

    def test_pause_splits_and_lone_tail_merges(self):
        ws = words([(0, .3, "one"), (.3, .6, "two"), (3.0, 3.3, "three"), (3.3, 3.6, "four")])
        g = captions.group_words(ws, max_words=3)
        self.assertEqual([len(x.words) for x in g], [2, 2])
        ws = words([(0, .3, "a"), (.3, .6, "b"), (.6, .9, "c"), (.9, 1.2, "d")])
        g = captions.group_words(ws, max_words=3)
        self.assertEqual([len(x.words) for x in g], [4])  # lone 'd' merged (cap 4)

    def test_ass_time(self):
        self.assertEqual(captions.ass_time(0), "0:00:00.00")
        self.assertEqual(captions.ass_time(3661.256), "1:01:01.26")
        self.assertEqual(captions.ass_time(-3), "0:00:00.00")

    def test_escape(self):
        self.assertEqual(captions.ass_escape("a{b}\\c\nd"), "a(b)c d")

    def _groups(self):
        return captions.group_words(words([(0, .4, "hello"), (.4, .8, "big"), (.8, 1.2, "world"),
                                           (2.0, 2.4, "next"), (2.4, 2.8, "one")]), max_words=3)

    def test_ass_classic_and_bold(self):
        a = captions.build_ass(self._groups(), "classic", 1080, 1920)
        self.assertIn("PlayResX: 1080", a)
        self.assertIn("PlayResY: 1920", a)
        self.assertIn("hello big world", a)          # not uppercased
        self.assertEqual(a.count("Dialogue:"), 2)
        self.assertIn(",2,64,64,230,1", a)           # alignment 2, side 6%, MarginV 12% of 1920
        b = captions.build_ass(self._groups(), "bold", 1080, 1920)
        self.assertIn("HELLO BIG WORLD", b)
        self.assertIn("&H0000FFFF", b)               # yellow
        self.assertIn(",-1,0,0,0,100", b)            # bold flag

    def test_ass_karaoke_per_word_events(self):
        k = captions.build_ass(self._groups(), "karaoke", 1080, 1920)
        events = [l for l in k.splitlines() if l.startswith("Dialogue")]
        self.assertEqual(len(events), 5)             # one per word
        self.assertEqual(events[0].count(captions.HIGHLIGHT), 1)
        self.assertIn("HELLO", events[0])
        # contiguous: word 1 ends where word 2 starts
        self.assertEqual(events[0].split(",")[2], events[1].split(",")[1])

    def test_style_sizes_scale_with_frame(self):
        p = captions.style_params("bold", 1080, 1920)
        self.assertLessEqual(p["size"], int(1080 * 0.095))
        l = captions.style_params("bold", 1920, 1080)
        self.assertEqual(l["size"], int(1080 * 0.06))
        self.assertGreaterEqual(captions.style_params("classic", 1080, 1920)["margin_v"], int(1920 * 0.12))

    def test_words_from_result(self):
        res = {"segments": [
            {"start": 0, "end": 1, "text": " hi there", "words": [
                {"word": " hi", "start": 0, "end": .4}, {"word": " there", "start": .4, "end": 1}]},
            {"start": 2, "end": 3, "text": " no words here", "words": []},
        ]}
        w = captions.words_from_result(res)
        self.assertEqual([x.text for x in w], ["hi", "there", "no", "words", "here"])
        self.assertAlmostEqual(w[-1].end, 3.0)


class FakeBE(http.server.BaseHTTPRequestHandler):
    log = []          # (path, auth, body)
    claim_queue = []  # list of responses: None => 204, dict => 200
    progress_status = 200

    def log_message(self, *a):
        pass

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_POST(self):
        body = self._body()
        FakeBE.log.append((self.path, self.headers.get("Authorization"), body))
        if self.path.endswith("/claim"):
            item = FakeBE.claim_queue.pop(0) if FakeBE.claim_queue else None
            if item is None:
                self.send_response(204)
                self.end_headers()
                return
            raw = json.dumps(item).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        if self.path.endswith("/progress") and FakeBE.progress_status == 409:
            self.send_response(409)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(204)
        self.end_headers()


class ClientWorkerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeBE)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        FakeBE.log.clear()
        FakeBE.claim_queue.clear()
        FakeBE.progress_status = 200
        self.client = BEClient(self.url, "tok", timeout=5)

    def test_claim_204_and_200_with_auth(self):
        self.assertIsNone(self.client.claim("w1", ["remove_bg"]))
        FakeBE.claim_queue.append({"id": "abc", "input_key": "i", "output_key": "o", "ai": {"remove_bg": {}}})
        job = self.client.claim("w1", ["remove_bg", "captions"])
        self.assertEqual(job["id"], "abc")
        path, auth, body = FakeBE.log[-1]
        self.assertEqual(path, "/internal/editor/claim")
        self.assertEqual(auth, "Bearer tok")
        self.assertEqual(body, {"worker_id": "w1", "caps": ["remove_bg", "captions"]})

    def test_progress_409_raises_cancelled(self):
        FakeBE.progress_status = 409
        with self.assertRaises(JobCancelled):
            self.client.progress("j", 10, "x")

    def _worker(self, run_job):
        from main import Worker
        return Worker(self.client, object(), ["remove_bg"], "w1", run_job=run_job,
                      idle_poll=0.05, backoff=0.05, heartbeat_every=0.05)

    def test_handle_done_failed_cancelled_aborted(self):
        job = {"id": "12345678-aaaa", "output_key": "out.mp4", "ai": {"remove_bg": {}}}
        w = self._worker(lambda j, **k: None)
        self.assertEqual(w.handle(job), "done")
        self.assertEqual(FakeBE.log[-1][0], "/internal/editor/jobs/12345678-aaaa/complete")
        self.assertEqual(FakeBE.log[-1][2], {"output_key": "out.mp4"})

        def boom(j, **k):
            raise ValueError("kaput")
        self.assertEqual(self._worker(boom).handle(job), "failed")
        path, _, body = FakeBE.log[-1]
        self.assertTrue(path.endswith("/fail"))
        self.assertIn("kaput", body["error"])

        FakeBE.log.clear()

        def cancelled(j, **k):
            raise JobCancelled("x")
        self.assertEqual(self._worker(cancelled).handle(job), "cancelled")
        self.assertEqual(FakeBE.log, [])  # no complete/fail after a cancel

        from ffutil import Aborted

        def aborted(j, **k):
            raise Aborted()
        self.assertEqual(self._worker(aborted).handle(job), "aborted")
        self.assertEqual(FakeBE.log, [])

    def test_progress_409_through_report_aborts_job_without_fail(self):
        """report() -> BE 409 -> JobCancelled out of run_job -> worker drops the job quietly."""
        FakeBE.progress_status = 409

        def run(j, *, report, **k):
            report(50, "msg", force=True)
            raise AssertionError("must not get here")
        job = {"id": "deadbeef-0", "output_key": "o", "ai": {"remove_bg": {}}}
        self.assertEqual(self._worker(run).handle(job), "cancelled")
        paths = [p for p, _, _ in FakeBE.log]
        self.assertFalse(any(p.endswith(("/fail", "/complete")) for p in paths))

    def test_run_loop_claims_then_idles_and_heartbeats(self):
        FakeBE.claim_queue.append({"id": "cafe0000-1", "input_key": "i", "output_key": "o", "ai": {"remove_bg": {}}})
        handled = []
        w = self._worker(lambda j, **k: handled.append(j["id"]))
        t = threading.Thread(target=w.run)
        t.start()
        deadline = 3.0
        import time
        end = time.time() + deadline
        while time.time() < end and not any(p.endswith("/heartbeat") for p, _, _ in FakeBE.log):
            time.sleep(0.02)
        w.stop.set()
        t.join(5)
        self.assertFalse(t.is_alive())
        self.assertEqual(handled, ["cafe0000-1"])
        paths = [p for p, _, _ in FakeBE.log]
        self.assertIn("/internal/editor/heartbeat", paths)
        self.assertGreaterEqual(paths.count("/internal/editor/claim"), 2)  # claimed, then idle 204

    def test_claim_error_backs_off_and_continues(self):
        bad = BEClient("http://127.0.0.1:9", "t", timeout=0.5)  # connection refused
        from main import Worker
        w = Worker(bad, object(), [], "w", idle_poll=0.05, backoff=0.05, heartbeat_every=0.05)
        t = threading.Thread(target=w.run)
        t.start()
        import time
        time.sleep(0.3)
        self.assertTrue(t.is_alive())  # did not crash
        w.stop.set()
        t.join(5)
        self.assertFalse(t.is_alive())


class FakeS3:
    def __init__(self):
        self.downloaded, self.uploaded = [], []

    def download(self, key, path):
        with open(path, "wb") as f:
            f.write(b"x")
        self.downloaded.append(key)

    def upload(self, path, key, ct="video/mp4"):
        with open(path, "rb") as f:
            self.uploaded.append((key, f.read()))


class JobRunnerTests(unittest.TestCase):
    def _info(self):
        return ffutil.VideoInfo(1080, 1920, 1080, 1920, "30/1", 30.0, 10.0, True, "aac")

    def _loader(self, order):
        class Op:
            def __init__(self, name):
                self.name = name

            def run(self, src, dst, info, spec, on_progress):
                order.append((self.name, os.path.basename(src)))
                on_progress(0.5)
                with open(dst, "wb") as f:
                    f.write(self.name.encode())
                on_progress(1.0)
        return lambda name: Op(name)

    def test_order_progress_upload(self):
        import jobrunner
        order, prog = [], []
        s3 = FakeS3()
        d = tempfile.mkdtemp()
        try:
            job = {"input_key": "in", "output_key": "out", "ai": {"captions": {}, "remove_bg": {}, "relight": {}}}
            jobrunner.run_job(job, s3=s3, report=lambda p, m, force=False: prog.append(p), workdir=d,
                              caps=["remove_bg", "relight", "captions"], should_stop=lambda: False,
                              op_loader=self._loader(order), probe_fn=lambda p: self._info())
        finally:
            shutil.rmtree(d, ignore_errors=True)
        self.assertEqual([o[0] for o in order], ["remove_bg", "relight", "captions"])
        self.assertEqual(order[0][1], "in.mp4")
        self.assertEqual(order[1][1], "step0_remove_bg.mp4")  # chained intermediates
        self.assertEqual(s3.uploaded, [("out", b"captions")])
        self.assertEqual(sorted(prog), prog)                 # monotonic
        self.assertLess(max(prog), 100)

    def test_glow_shares_the_matting_pass_with_remove_bg(self):
        import jobrunner
        seen = []

        def loader(name):
            class Op:
                @staticmethod
                def run(src, dst, info, spec, on_progress):
                    seen.append((name, spec))
                    with open(dst, "wb") as f:
                        f.write(b"x")
                    on_progress(1.0)
            return Op
        d = tempfile.mkdtemp()
        try:
            ai = {"remove_bg": {"background": {"kind": "color", "color": "#000000"}},
                  "glow": {"color": "#ffb43c", "intensity": 0.8, "size": 18}}
            jobrunner.run_job({"input_key": "in", "output_key": "out", "ai": ai}, s3=FakeS3(),
                              report=lambda *a, **k: None, workdir=d, caps=["remove_bg", "glow"],
                              should_stop=lambda: False, op_loader=loader, probe_fn=lambda p: self._info())
            self.assertEqual([n for n, _ in seen], ["remove_bg"])  # no separate glow pass
            self.assertEqual(seen[0][1]["glow"]["size"], 18)
            seen.clear()
            jobrunner.run_job({"input_key": "in", "output_key": "out", "ai": {"glow": {}}}, s3=FakeS3(),
                              report=lambda *a, **k: None, workdir=d, caps=["remove_bg", "glow"],
                              should_stop=lambda: False, op_loader=loader, probe_fn=lambda p: self._info())
            self.assertEqual([n for n, _ in seen], ["glow"])  # alone: keeps the background
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_video_background_is_downloaded_and_its_path_passed_on(self):
        import jobrunner
        seen, s3 = [], FakeS3()

        def loader(name):
            class Op:
                @staticmethod
                def run(src, dst, info, spec, on_progress):
                    seen.append(spec)
                    with open(dst, "wb") as f:
                        f.write(b"x")
                    on_progress(1.0)
            return Op
        d = tempfile.mkdtemp()
        try:
            ai = {"remove_bg": {"background": {"kind": "video", "key": "videos/u/bg.mp4"}}}
            jobrunner.run_job({"input_key": "in", "output_key": "out", "ai": ai}, s3=s3,
                              report=lambda *a, **k: None, workdir=d, caps=["remove_bg"],
                              should_stop=lambda: False, op_loader=loader, probe_fn=lambda p: self._info())
            self.assertEqual(sorted(s3.downloaded), ["in", "videos/u/bg.mp4"])
            self.assertTrue(seen[0]["background"]["path"].endswith("bg.mp4"))
            with self.assertRaisesRegex(RuntimeError, "key is missing"):
                jobrunner.run_job({"input_key": "in", "output_key": "out",
                                   "ai": {"remove_bg": {"background": {"kind": "video"}}}}, s3=FakeS3(),
                                  report=lambda *a, **k: None, workdir=d, caps=["remove_bg"],
                                  should_stop=lambda: False, op_loader=loader, probe_fn=lambda p: self._info())
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_missing_cap_and_stop(self):
        import jobrunner
        from ffutil import Aborted
        d = tempfile.mkdtemp()
        try:
            job = {"input_key": "in", "output_key": "out", "ai": {"relight": {}}}
            with self.assertRaisesRegex(RuntimeError, "cannot run: relight"):
                jobrunner.run_job(job, s3=FakeS3(), report=lambda *a, **k: None, workdir=d, caps=["remove_bg"],
                                  should_stop=lambda: False)
            with self.assertRaises(Aborted):
                jobrunner.run_job({"input_key": "in", "output_key": "o", "ai": {"remove_bg": {}}}, s3=FakeS3(),
                                  report=lambda *a, **k: None, workdir=d, caps=["remove_bg"],
                                  should_stop=lambda: True, op_loader=self._loader([]),
                                  probe_fn=lambda p: self._info())
        finally:
            shutil.rmtree(d, ignore_errors=True)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg not installed")
class FfmpegPlumbingTests(unittest.TestCase):
    """Real ffmpeg, no GPU: checks the rawvideo pipe round-trip keeps size/fps/audio."""

    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp()
        cls.src = os.path.join(cls.d, "src.mp4")
        r = subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x240:r=25:d=1.2",
             "-f", "lavfi", "-i", "sine=f=440:d=1.2", "-c:v", "libx264", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-shortest", cls.src], capture_output=True)
        if r.returncode != 0:
            raise unittest.SkipTest("ffmpeg lacks libx264/aac: " + r.stderr.decode()[-200:])

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.d, ignore_errors=True)

    def test_roundtrip(self):
        import numpy as np
        from frames import process_frames
        info = ffutil.probe(self.src)
        self.assertEqual((info.width, info.height), (320, 240))
        self.assertTrue(info.has_audio)
        dst = os.path.join(self.d, "out.mp4")
        seen, prog = [], []

        def fn(frame, i):
            seen.append(i)
            out = frame.copy()
            out[:, :, 0] = 255  # visible change
            return out
        n = process_frames(self.src, dst, info, fn, prog.append)
        self.assertEqual(n, 30)
        o = ffutil.probe(dst)
        self.assertEqual((o.width, o.height), (320, 240))
        self.assertAlmostEqual(o.fps_float, 25.0, places=1)
        self.assertTrue(o.has_audio)
        self.assertEqual(o.audio_codec, "aac")
        self.assertAlmostEqual(o.duration, info.duration, delta=0.2)

    def test_abort_from_progress_kills_children(self):
        from frames import process_frames
        info = ffutil.probe(self.src)

        def prog(p):
            raise ffutil.Aborted()
        with self.assertRaises(ffutil.Aborted):
            process_frames(self.src, os.path.join(self.d, "x.mp4"), info,
                           lambda f, i: f, prog)

    def test_wrong_frame_shape_is_an_error(self):
        from frames import process_frames
        info = ffutil.probe(self.src)
        with self.assertRaises(RuntimeError):
            process_frames(self.src, os.path.join(self.d, "y.mp4"), info, lambda f, i: f[:10])


if __name__ == "__main__":
    unittest.main()


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg not installed")
class LoopingVideoTests(unittest.TestCase):
    def test_covers_target_size_and_loops(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        from ops.bgvideo import LoopingVideo
        d = tempfile.mkdtemp()
        try:
            src = os.path.join(d, "bg.mp4")
            # 1 s at 5 fps = 5 frames, 128x64 (landscape) -> must cover a portrait 64x96 target
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=128x64:r=5:d=1",
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", src], check=True)
            v = LoopingVideo(src, 64, 96, "5")
            try:
                frames = [v.read() for _ in range(12)]  # more than the 5 frames the clip has
            finally:
                v.close()
            self.assertEqual(frames[0].shape, (96, 64, 3))
            self.assertTrue((frames[0] == frames[5]).all())  # restarted from the beginning
            self.assertFalse((frames[0] == frames[2]).all())  # but it does move
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_broken_file_is_a_clear_error(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        from ops.bgvideo import LoopingVideo
        d = tempfile.mkdtemp()
        try:
            bad = os.path.join(d, "bad.mp4")
            with open(bad, "wb") as f:
                f.write(b"not a video")
            v = LoopingVideo(bad, 64, 96, "5")
            try:
                with self.assertRaisesRegex(RuntimeError, "no frames"):
                    v.read()
            finally:
                v.close()
        finally:
            shutil.rmtree(d, ignore_errors=True)


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg not installed")
class BackgroundPositionTests(unittest.TestCase):
    """The window can be moved over a landscape clip and zoomed; the output keeps the frame size."""

    def _frame(self, src, **kw):
        from ops.bgvideo import LoopingVideo
        v = LoopingVideo(src, 64, 96, "5", **kw)
        try:
            return v.read()
        finally:
            v.close()

    def test_pan_and_zoom_change_the_crop_but_not_the_size(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        d = tempfile.mkdtemp()
        try:
            src = os.path.join(d, "bg.mp4")
            # left half red, right half blue, landscape 192x96: a portrait 64x96 window sees only a slice
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i",
                            "color=c=red:s=96x96:r=5:d=1[a];color=c=blue:s=96x96:r=5:d=1[b];[a][b]hstack",
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", src], check=True)
            left = self._frame(src, x=0.0)
            right = self._frame(src, x=1.0)
            center = self._frame(src)
            zoomed = self._frame(src, x=0.0, zoom=2.0)
            for f in (left, right, center, zoomed):
                self.assertEqual(f.shape, (96, 64, 3))
            self.assertGreater(int(left[48, 32, 0]), 150)    # red at the left edge
            self.assertGreater(int(right[48, 32, 2]), 150)   # blue at the right edge
            self.assertFalse((left == right).all())
            self.assertFalse((left == zoomed).all())
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_filter_string_is_the_css_cover_formula(self):
        from ops.bgvideo import cover_filter
        f = cover_filter(1080, 1920, "30", 0.25, 0.75, 2)
        self.assertIn("max(1080/iw,1920/ih)*2.0000", f)
        self.assertIn("(in_w-1080)*0.2500", f)
        self.assertIn("(in_h-1920)*0.7500", f)
