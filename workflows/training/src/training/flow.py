import os

import mlflow
import mlflow.sklearn
from prefect import flow, task
from sklearn.datasets import load_iris
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split


@task
def train_model(n_estimators: int) -> float:
    data = load_iris()
    x_train, x_test, y_train, y_test = train_test_split(
        data.data, data.target, test_size=0.2, random_state=42
    )
    model = RandomForestClassifier(n_estimators=n_estimators, random_state=42)
    model.fit(x_train, y_train)
    accuracy = float(model.score(x_test, y_test))

    mlflow.set_tracking_uri(os.environ["MLFLOW_TRACKING_URI"])
    mlflow.set_experiment("phase1-smoke-test")
    with mlflow.start_run():
        mlflow.log_param("n_estimators", n_estimators)
        mlflow.log_metric("accuracy", accuracy)
        mlflow.sklearn.log_model(model, name="model")

    return accuracy


@flow(name="training")
def training(n_estimators: int = 50) -> float:
    return train_model(n_estimators)


if __name__ == "__main__":
    training()

