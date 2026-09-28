from data_ingestion.flow import data_ingestion


def test_flow_name() -> None:
    assert data_ingestion.name == "data-ingestion"

