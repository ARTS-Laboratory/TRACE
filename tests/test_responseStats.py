from copy import deepcopy
import json
import unittest
from types import SimpleNamespace

from Functions.responseStats import ResponseStats

class TestReponseStats(unittest.TestCase):
    def setUp(self):
        self.stats = ResponseStats()
        self.stats.set_model(
            SimpleNamespace(context_length=262144)
        )
        
        self.stats.set_llm(prompt_tokens=1000, generated_tokens=100, prompt_duration=500000000, generation_duration=2000000000, load_duration=0, total_duration=2500000000)
        self.snapshot_1 = self.stats.iteration_to_dict()
        
        self.stats.set_llm(prompt_tokens=1500, generated_tokens=200, prompt_duration=600000000, generation_duration=4000000000, load_duration=0, total_duration=4600000000)
        self.snapshot_2 = self.stats.iteration_to_dict()
        
    def test_iteration_to_dict(self):
        snapshot_1 = deepcopy(self.snapshot_1)
        
        self.assertEqual(snapshot_1["model"]["context_length"], 262144)
        self.assertEqual(snapshot_1["model"]["context_used"], 1000)
        self.assertAlmostEqual(snapshot_1["model"]["context_usage"],0.38185, places=5,)
        
        self.assertEqual(snapshot_1["tokens"]["prompt"], 1000)
        self.assertEqual(snapshot_1["tokens"]["generated"], 100)
        self.assertEqual(snapshot_1["tokens"]["prompt_processed"], 1000)
        self.assertEqual(snapshot_1["tokens"]["cached"], 0)
        
        self.assertEqual(snapshot_1["speed"]["prompt"], 2000)
        self.assertEqual(snapshot_1["speed"]["generation"], 50)
        
        self.assertEqual(snapshot_1["timing"]["load"], 0)
        self.assertEqual(snapshot_1["timing"]["thinking"], 0.5)
        self.assertEqual(snapshot_1["timing"]["generation"], 2)
        self.assertEqual(snapshot_1["timing"]["model_total"], 2.5)
        
        
        self.assertNotIn("tools", snapshot_1)
        self.assertNotIn("overall", snapshot_1["timing"])
        
    def test_iteration_json_serialization(self):
        try:
            result = json.dumps(self.snapshot_1)
            self.assertIsInstance(result, str)
        except (TypeError, OverflowError) as e:
            self.fail(f"Object failed JSON serialization: {e}")
        
    def test_iteration_snapshot_independence(self):
        
        self.assertEqual(self.snapshot_2["model"]["context_length"], 262144)
        self.assertEqual(self.snapshot_2["model"]["context_used"], 1500)
        self.assertAlmostEqual(self.snapshot_2["model"]["context_usage"],0.57259, places=5,)
        
        self.assertEqual(self.snapshot_2["tokens"]["prompt"], 1500)
        self.assertEqual(self.snapshot_2["tokens"]["generated"], 200)
        self.assertEqual(self.snapshot_2["tokens"]["prompt_processed"], 1500)
        self.assertEqual(self.snapshot_2["tokens"]["cached"], 0)
        
        self.assertEqual(self.snapshot_2["speed"]["prompt"],  2500)
        self.assertEqual(self.snapshot_2["speed"]["generation"], 50)
        
        self.assertEqual(self.snapshot_2["timing"]["load"], 0)
        self.assertEqual(self.snapshot_2["timing"]["thinking"], 0.6)
        self.assertEqual(self.snapshot_2["timing"]["generation"], 4)
        self.assertEqual(self.snapshot_2["timing"]["model_total"], 4.6)
        
        
        self.assertNotIn("tools", self.snapshot_2)
        self.assertNotIn("overall", self.snapshot_2["timing"])
        
        self.assertIsNot(self.snapshot_1, self.snapshot_2)
        
        snapshot_1 = deepcopy(self.snapshot_1) 
        self.snapshot_2["tokens"]["prompt"] = 20000000
        
        self.assertEqual(snapshot_1, self.snapshot_1)
        self.assertIsNot(
            self.snapshot_1["tokens"],
            self.snapshot_2["tokens"],
        )
                
    def test_iteration_unknown_context_length(self):
        self.stats.set_model(
            SimpleNamespace(context_length=0)
        )
        
        zero_context_snapshot = self.stats.iteration_to_dict()
        
        self.assertEqual(zero_context_snapshot["model"]["context_length"], 0)
        self.assertEqual(zero_context_snapshot["model"]["context_used"], 1500)
        self.assertIsNone(zero_context_snapshot["model"]["context_usage"])
    
if __name__ == "__main__":
    unittest.main()