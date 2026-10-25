from app.celery_app import celery_app
from app import taches


@celery_app.task
def purger_journal_activite():
    return taches.purger_journal_activite()
