# Application starters

From the Romeo checkout, set PYTHONPATH to integrations/python and run
data_pipeline.py to process the included CSV. The pipeline calls the Romeo
model in a batch. prediction_api.py provides a local HTTP demonstration
accepting POST /predict with JSON such as {"features":[1,2,3,4]}.

These examples use Python's standard library as the application host.
Other Python libraries can be used in the host process. Romeo's own
package collection remains separate.
