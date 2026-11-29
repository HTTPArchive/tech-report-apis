.PHONY: *

TF := terraform -chdir=terraform

tf_init:
	$(TF) init

tf_plan: tf_init
	$(TF) fmt -check && $(TF) validate && $(TF) plan $(ARGS)

tf_apply: tf_init
	$(TF) apply -auto-approve $(ARGS)

tf_import: tf_init
	$(TF) import '$(ADDR)' '$(ID)'

test_e2e:
	npx turbo run test:e2e

run:
	npm --workspace=report-api run function

test:
	npx turbo run test
