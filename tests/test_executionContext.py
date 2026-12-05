import unittest
from copy import deepcopy
from dataclasses import FrozenInstanceError
from operator import attrgetter

from Functions.Agent.executionContext import (
    ExecutionContext,
    create_child_context,
    create_root_context,
)


class TestExecutionContext(unittest.TestCase):
    def setUp(self):
        self.test_dataclass = ExecutionContext(
            conversation_id=1,
            assistant_message_id=1,
            job_id="1",
            agent_id=None,
            agent_invocation_id=None,
            span_id="1",
            parent_span_id=None,
        )

        self.root_context_1 = create_root_context(
            conversation_id=1, assistant_message_id=1
        )
        self.root_context_2 = create_root_context(
            conversation_id=1, assistant_message_id=1
        )

    def test_if_ExecutionContext_dataclass_works(self):

        self.assertEqual(self.test_dataclass.span_id, "1")

    def test_frozen_instance_error_raise(self):
        with self.assertRaises(FrozenInstanceError):
            self.test_dataclass.span_id = "21223"

    def test_ExecutionContext_root_context_creation(self):

        self.assertEqual(
            self.root_context_1.conversation_id, self.root_context_2.conversation_id
        )
        self.assertEqual(
            self.root_context_1.assistant_message_id,
            self.root_context_2.assistant_message_id,
        )
        self.assertNotEqual(self.root_context_1.job_id, self.root_context_2.job_id)
        self.assertNotEqual(self.root_context_1.span_id, self.root_context_2.span_id)

        self.assertIsNone(self.root_context_1.agent_id)
        self.assertIsNone(self.root_context_1.agent_invocation_id)
        self.assertIsNone(self.root_context_1.parent_span_id)

        self.assertIsNone(self.root_context_2.agent_id)
        self.assertIsNone(self.root_context_2.agent_invocation_id)
        self.assertIsNone(self.root_context_2.parent_span_id)

    def test_parent_and_child_root_context_creation(self):
        test_1 = deepcopy(self.test_dataclass)
        child_1 = create_child_context(test_1)
        child_2 = create_child_context(test_1)

        self.assertNotEqual(child_1.span_id, test_1.span_id)
        self.assertEqual(child_1.parent_span_id, test_1.span_id)
        self.assertEqual(type(child_1.span_id), str)

        child_result = list(
            attrgetter(
                "conversation_id",
                "assistant_message_id",
                "job_id",
                "agent_id",
                "agent_invocation_id",
            )(child_1)
        )
        parent_result = list(
            attrgetter(
                "conversation_id",
                "assistant_message_id",
                "job_id",
                "agent_id",
                "agent_invocation_id",
            )(test_1)
        )

        self.assertEqual(child_result, parent_result)
        self.assertEqual(test_1, self.test_dataclass)

        self.assertEqual(child_1.parent_span_id, child_2.parent_span_id)
        self.assertNotEqual(child_1.span_id, child_2.span_id)


if __name__ == "__main__":
    unittest.main()
