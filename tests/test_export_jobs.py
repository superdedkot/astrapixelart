import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from src import export_jobs


class ExportJobTests(unittest.TestCase):
    def test_job_is_polled_and_result_is_consumed(self):
        token = export_jobs.start("test", lambda **params: {"path": params["path"]}, {"path": "ok"})["job"]
        for _ in range(20):
            result = export_jobs.poll(token)
            if not result["pending"]:
                self.assertEqual(result["result"], {"path": "ok"})
                break
            time.sleep(.01)
        else:
            self.fail("job did not finish")
        self.assertEqual(export_jobs.poll(token), result)

    def test_job_failure_is_reported(self):
        token = export_jobs.start("test", lambda **params: (_ for _ in ()).throw(ValueError("bad export")), {})["job"]
        for _ in range(20):
            try:
                result = export_jobs.poll(token)
            except ValueError as error:
                self.assertEqual(str(error), "bad export")
                with self.assertRaisesRegex(ValueError, "bad export"):
                    export_jobs.poll(token)
                break
            if not result["pending"]:
                self.fail("failed job returned success")
            time.sleep(.01)
        else:
            self.fail("failed job did not finish")

    def test_export_style_handler_receives_one_params_object(self):
        received = []

        def export_style(params):
            received.append(params)
            return {"path": "ok"}

        token = export_jobs.start("export_gif", lambda **data: export_style(data),
                                 {"frames": ["png"], "fps": 8})["job"]
        for _ in range(20):
            result = export_jobs.poll(token)
            if not result["pending"]:
                self.assertEqual(result["result"], {"path": "ok"})
                self.assertEqual(received, [{"frames": ["png"], "fps": 8}])
                break
            time.sleep(.01)
        else:
            self.fail("export job did not finish")

    def test_completed_result_survives_in_memory_job_loss(self):
        with TemporaryDirectory() as directory:
            token = export_jobs.start("export_gif", lambda **data: {"path": "created.gif"},
                                      {}, projects_dir=Path(directory))["job"]
            for _ in range(20):
                result = export_jobs.poll(token)
                if not result["pending"]:
                    break
                time.sleep(.01)
            export_jobs._jobs.pop(token, None)
            self.assertEqual(export_jobs.poll(token), result)

    def test_persisted_result_uses_explicit_projects_directory(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            token = export_jobs.start("export_apng", lambda **data: {"path": "created.apng"},
                                      {}, projects_dir=root)["job"]
            for _ in range(20):
                result = export_jobs.poll(token, root)
                if not result["pending"]:
                    break
                time.sleep(.01)
            export_jobs._jobs.pop(token, None)
            export_jobs._record_paths.pop(token, None)
            self.assertEqual(export_jobs.poll(token, root), result)

    def test_failed_result_survives_in_memory_job_loss(self):
        with TemporaryDirectory() as directory:
            token = export_jobs.start("export_gif",
                lambda **data: (_ for _ in ()).throw(ValueError("encoder failed")),
                {}, projects_dir=Path(directory))["job"]
            for _ in range(20):
                try:
                    export_jobs.poll(token)
                except ValueError:
                    break
                time.sleep(.01)
            export_jobs._jobs.pop(token, None)
            with self.assertRaisesRegex(ValueError, "encoder failed"):
                export_jobs.poll(token)


if __name__ == "__main__":
    unittest.main()