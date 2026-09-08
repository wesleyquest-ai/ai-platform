from training.flow import training


def test_flow_name() -> None:
    assert training.name == "training"

